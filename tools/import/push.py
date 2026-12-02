"""Sends out/import.json to the Gym Tracker Apps Script, the same way the app syncs.

    python3 -I tools/import/push.py              # dry run: shows what would be sent
    GYM_SYNC_URL=... GYM_SYNC_TOKEN=... python3 -I tools/import/push.py --send

The URL and the token are read from the environment only and are never printed. Records carry
fixed ids and a fixed `updatedAt`, so running this again changes nothing on the server.
"""
import argparse
import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))

#: Must match PROTOCOL_VERSION in apps-script/Code.gs.
PROTOCOL_VERSION = 4
#: The only host the token is ever sent to (same rule as src/workout/application/syncUrl.ts).
SYNC_HOST = 'script.google.com'
#: Apps Script answers through a redirect to this domain; the redirect is a GET without the body.
REDIRECT_HOSTS = ('script.google.com', 'script.googleusercontent.com')
#: Well below the server limits (MAX_OPS 500, MAX_BODY_CHARS 200000).
BATCH_OPS = 200
BATCH_CHARS = 150000
MIN_TOKEN_LENGTH = 24
#: The server may wait 25 s for its lock before working.
TIMEOUT_SECONDS = 90


class PushError(Exception):
    pass


def url_problem(raw):
    try:
        url = urllib.parse.urlsplit(raw)
        port = url.port
    except ValueError:
        return 'GYM_SYNC_URL is not a valid URL'
    if url.scheme != 'https':
        return 'GYM_SYNC_URL must start with https://'
    if url.hostname != SYNC_HOST or port is not None or url.username or url.password:
        return 'GYM_SYNC_URL must be on https://%s/' % SYNC_HOST
    return None


class GoogleRedirects(urllib.request.HTTPRedirectHandler):
    """Follows the Apps Script redirect, and nothing that leads off Google's script hosts."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        target = urllib.parse.urlsplit(newurl)
        if target.scheme != 'https' or target.hostname not in REDIRECT_HOSTS:
            raise PushError('the server redirected somewhere unexpected: check the deployment access is "Anyone"')
        # The standard handler turns the POST into a GET and drops the body (and the token with it).
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def batches(records, token):
    """Splits the records into request bodies within the op and size limits."""
    out, current = [], []

    def body(sets):
        # ASCII-only JSON: its length in characters is the same whatever the server counts.
        return json.dumps({'token': token, 'action': 'push', 'ops': [{'op': 'upsert', 'set': s} for s in sets]})

    for record in records:
        if current and (len(current) >= BATCH_OPS or len(body(current + [record])) > BATCH_CHARS):
            out.append((len(current), body(current)))
            current = []
        current.append(record)
    if current:
        out.append((len(current), body(current)))
    return out


def post(opener, url, body):
    request = urllib.request.Request(
        url, data=body.encode('utf-8'), method='POST', headers={'Content-Type': 'text/plain;charset=utf-8'})
    # Errors are reported without the exception text: it may quote the URL.
    try:
        with opener.open(request, timeout=TIMEOUT_SECONDS) as response:
            text = response.read().decode('utf-8', 'replace')
    except PushError:
        raise
    except urllib.error.HTTPError as err:
        raise PushError('the server answered HTTP %d' % err.code)
    except (urllib.error.URLError, OSError) as err:
        raise PushError('network error (%s)' % type(getattr(err, 'reason', err)).__name__)
    try:
        reply = json.loads(text)
    except ValueError:
        raise PushError('unexpected response: check the URL ends in /exec and the deployment access is "Anyone"')
    if not isinstance(reply, dict):
        raise PushError('the server did not confirm the push')
    if reply.get('ok') is not True:
        error = reply.get('error')
        if error == 'unauthorized':
            raise PushError('wrong token')
        raise PushError(error if isinstance(error, str) else 'the server did not confirm the push')
    if reply.get('v') != PROTOCOL_VERSION:
        raise PushError('the Apps Script speaks another protocol version: deploy the current Code.gs '
                        '(see apps-script/README.md) or update this importer')
    return reply


def main():
    args = argparse.ArgumentParser(description='Push the built history import to the Apps Script.')
    args.add_argument('--file', default=os.path.join(HERE, 'out', 'import.json'), help='records built by build.py')
    mode = args.add_mutually_exclusive_group()
    mode.add_argument('--dry-run', action='store_true', help='show what would be sent (default)')
    mode.add_argument('--send', action='store_true', help='really send it')
    options = args.parse_args()

    with open(options.file, encoding='utf-8') as handle:
        records = json.load(handle)
    if not isinstance(records, list) or not records:
        sys.exit('No records in %s: run build.py first' % options.file)

    url = os.environ.get('GYM_SYNC_URL', '')
    token = os.environ.get('GYM_SYNC_TOKEN', '')

    if not options.send:
        plan = batches(records, 'x' * 64)
        print('DRY RUN: nothing is sent. Add --send to push.')
        print('Records: %d, dates %s .. %s' % (len(records), min(r['date'] for r in records), max(r['date'] for r in records)))
        print('Requests: %d POST (text/plain) with {token, action: "push", ops: [{op: "upsert", set}]}' % len(plan))
        for index, (count, body) in enumerate(plan, 1):
            print('  batch %2d: %3d ops, about %6d characters' % (index, count, len(body)))
        sample = dict(records[0])
        print('First op: ' + json.dumps({'op': 'upsert', 'set': sample}, ensure_ascii=False))
        print('GYM_SYNC_URL: %s' % ('set' if url else 'not set'))
        print('GYM_SYNC_TOKEN: %s' % ('set' if token else 'not set'))
        return

    if not url or not token:
        sys.exit('Set GYM_SYNC_URL and GYM_SYNC_TOKEN in the environment (never as arguments)')
    problem = url_problem(url)
    if problem:
        sys.exit(problem)
    if len(token) < MIN_TOKEN_LENGTH:
        sys.exit('GYM_SYNC_TOKEN is shorter than the %d characters the script requires' % MIN_TOKEN_LENGTH)

    opener = urllib.request.build_opener(GoogleRedirects)
    plan = batches(records, token)
    totals = {'applied': 0, 'skipped': 0, 'rejected': 0}
    for index, (count, body) in enumerate(plan, 1):
        try:
            reply = post(opener, url, body)
        except PushError as err:
            sys.exit('batch %d of %d FAILED: %s. Nothing after it was sent; fix it and run again '
                     '(what was already sent is skipped).' % (index, len(plan), err))
        rejected = reply.get('rejected') if isinstance(reply.get('rejected'), list) else []
        applied, skipped = reply.get('applied'), reply.get('skipped')
        print('batch %2d of %d: %d ops -> applied %s, skipped %s, rejected %d' % (
            index, len(plan), count, applied, skipped, len(rejected)))
        newer = reply.get('current') if isinstance(reply.get('current'), list) else []
        if newer:
            print('  %d of them were edited in the app after the import: the app version was kept' % len(newer))
        totals['applied'] += applied if isinstance(applied, int) else 0
        totals['skipped'] += skipped if isinstance(skipped, int) else 0
        totals['rejected'] += len(rejected)
        if rejected:
            for item in rejected[:20]:
                if isinstance(item, dict):
                    print('  rejected %s: %s' % (item.get('id'), item.get('reason')))
            sys.exit('batch %d of %d had rejected records: stopped.' % (index, len(plan)))
        if not isinstance(applied, int) or not isinstance(skipped, int) or applied + skipped != count:
            sys.exit('batch %d of %d: the server did not account for every record: stopped.' % (index, len(plan)))
    print('Done: applied %(applied)d, skipped %(skipped)d (already there), rejected %(rejected)d' % totals)
    print('Open the app and tap "Sync now" to pull the history.')


if __name__ == '__main__':
    main()
