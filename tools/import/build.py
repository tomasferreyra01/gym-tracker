"""Builds the history import: xlsx -> out/import.json, an array of SetEntry records.

    python3 -I tools/import/build.py "/path/RUTINA GYM 2026.xlsx"

Every decision taken about the spreadsheet (dates, names, units, typos) lives in the tables below.
The output is deterministic: the same spreadsheet always gives the same records with the same ids,
so pushing it twice never duplicates a set. The output is personal data and is git-ignored.
"""
import argparse
import collections
import datetime
import hashlib
import json
import os
import re
import sys

# `-I` keeps the script directory out of sys.path; parse.py sits next to this file.
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import parse  # noqa: E402

DAY_KEYS = ('mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun')
FIRST_DATE, LAST_DATE = '2026-05-18', '2026-12-01'
MAX_REPS, MAX_WEIGHT = 100, 1000
MAX_EXERCISE_CHARS, MAX_NOTE_CHARS = 100, 500

#: Sessions are stamped at noon in Buenos Aires (UTC-3), one second per set to keep their order.
NOON_UTC_HOUR = 15
#: One fixed "edited at" for the whole import: pushing again is a no-op on the server, and any
#: edit made in the app afterwards is newer and wins.
IMPORT_UPDATED_AT = int(datetime.datetime(2026, 12, 1, tzinfo=datetime.timezone.utc).timestamp() * 1000)

# ---------------------------------------------------------------------------------------------
# Dates
# ---------------------------------------------------------------------------------------------

#: Header cell -> real training date, where the written one is a typo or a copy of the week before.
DATE_FIXES = {
    'SQUAT!A12': '2026-05-27',      # written Thu 28/05, the day of UPPER
    'UPPER!N2': '2026-07-02',       # written 02/06 under JULIO
    'PULL!N2': '2026-07-07',        # written Thu 09/07, the day of UPPER
    'HAMSTRING!N11': '2026-07-17',  # written Wed 15/07, the day of SQUAT
    'SQUAT!N92': '2026-08-26',      # repeats 19/08
    'SQUAT!N125': '2026-09-17',     # written Tue 15/09, the day of PUSH
    'SQUAT!N180': '2026-10-29',     # repeats 22/10
    'SQUAT!N213': '2026-11-26',     # repeats 19/11
}
#: Block without a SEMANA row (first cell of its column-header row) -> date.
UNDATED_BLOCKS = {'HAMSTRING!A12': '2026-05-29'}
#: (sheet, group) whose headers say "Semana del <Monday>": the session was that Friday.
MONDAY_HEADERS = {('HAMSTRING', 'A-L'): 4}

# ---------------------------------------------------------------------------------------------
# Exercise names: cleaned lowercase name in the sheet -> (name in the app, variant kept as a note)
# ---------------------------------------------------------------------------------------------

NAMES = {
    'press plano': ('Press plano', None),
    'press inclinado mancuernas': ('Press inclinado mancuernas', None),
    'press militar mancuernas': ('Press militar mancuernas', None),
    'press militar': ('Press militar mancuernas', None),
    'aperturas / cruce en polea': ('Aperturas / cruce en polea', None),
    'cruce en polea': ('Aperturas polea', None),
    'cruze poleas': ('Aperturas polea', None),
    'cruce poleas sentado': ('Aperturas polea', 'sentado'),
    'aperturas polea': ('Aperturas polea', None),
    'aperturas con mancuernas': ('Aperturas con mancuernas', None),
    'aperturas con manc.': ('Aperturas con mancuernas', None),
    'peck fly': ('Peck fly', None),
    'vuelos sentado (deltoides post.)': ('Vuelos sentado (deltoides post.)', None),
    'vuelos': ('Vuelos sentado (deltoides post.)', None),
    'vuelos laterales': ('Vuelos laterales', None),
    'vuelos posteriores': ('Vuelos posteriores', None),
    'press frances barra w': ('Press francés barra W', None),
    'press francés mancuerna': ('Press francés mancuerna', None),
    'triceps barra': ('Tríceps barra W', None),
    'triceps barra w': ('Tríceps barra W', None),
    'tríceps barra w': ('Tríceps barra W', None),
    'triceps soga': ('Tríceps soga', None),
    'triceps uni': ('Tríceps unilateral polea', None),
    'tríceps uni': ('Tríceps unilateral polea', None),
    'tríceps unilateral polea': ('Tríceps unilateral polea', None),
    'abs': ('Abs', None),
    'absdominales': ('Abs', None),
    'pull over': ('Pull over', None),
    'remo con barra': ('Remo libre', None),
    'remo libre': ('Remo libre', None),
    'jalón cerrado': ('Jalón agarre neutro', 'cerrado'),
    'jalon agarre neutro': ('Jalón agarre neutro', None),
    'jalón neutro': ('Jalón agarre neutro', None),
    'dorsalera neutra': ('Jalón agarre neutro', 'dorsalera neutra'),
    'jalon agarra abierto': ('Jalón agarre abierto', None),
    'jalón agarre abierto': ('Jalón agarre abierto', None),
    'curl martillo': ('Curl martillo', None),
    'curl martillo sentado': ('Curl martillo', 'sentado'),
    'bayesian polea (unilateral)': ('Curl bayesian en polea (unilateral)', None),
    'curl con barra w': ('Curl con barra W', None),
    'curl inclinado manc': ('Curl inclinado mancuernas', None),
    'bíceps hombro atrás': ('Curl inclinado mancuernas', 'hombro atrás'),
    'bíceps codo atrás': ('Curl inclinado mancuernas', 'codo atrás'),
    'dominada c/l': ('Dominadas con lastre', None),
    'dominada c/lastre': ('Dominadas con lastre', None),
    'dominadas c/ lastre': ('Dominadas con lastre', None),
    'dominadas con lastre': ('Dominadas con lastre', None),
    'dominadas lastrado': ('Dominadas con lastre', None),
    'dominadas': ('Dominadas con lastre', None),
    'remo gironda': ('Remo gironda', None),
    'reno gironda': ('Remo gironda', None),
    'remo gironda uni': ('Remo gironda unilateral', None),
    'remo gironda(uni)': ('Remo gironda unilateral', None),
    'remo t': ('Remo T', None),
    'remo t abierto': ('Remo T', 'abierto'),
    'remo guiado': ('Remo guiado', None),
    'extensiones cuadriceps': ('Extensiones cuádriceps', None),
    'extensión cuádriceps unilateral': ('Extensión cuádriceps unilateral', None),
    'sillón cuadriceps': ('Sillón cuádriceps', None),
    'sentadilla hack': ('Sentadilla hack', None),
    'sentadilla libre': ('Sentadilla libre', None),
    'sentadilla pendular': ('Sentadilla pendular', None),
    'prensa': ('Prensa', None),
    'aductor': ('Aductor', None),
    'abductor': ('Abductor', None),
    'sillón isq': ('Sillón isquios', None),
    'sillón izq': ('Sillón isquios', None),
    'sillón isquios': ('Sillón isquios', None),
    'camilla isq': ('Camilla isquios', None),
    'curl femoral': ('Curl femoral', None),
    'gemelos': ('Gemelos', None),
    'gemelos hack': ('Gemelos', 'hack'),
    'gemelos smith': ('Gemelos', 'smith'),
    'elevaciones laterales en polea': ('Elevaciones laterales en polea', None),
    'elevaciones unilat': ('Elevaciones laterales en polea', 'unilateral'),
    'vuelos lat polea': ('Elevaciones laterales en polea', None),
    'vuelos unilateral': ('Elevaciones laterales en polea', 'unilateral'),
    'vuelos unilaterales': ('Elevaciones laterales en polea', 'unilateral'),
    'elevaciones unilat sent': ('Elevaciones laterales unilateral sentado', None),
    'elevaciones lat mancuernas': ('Elevaciones laterales mancuernas', None),
    'peso muerto': ('Peso muerto', None),
    'press inclinado con barra': ('Press inclinado con barra', None),
    'jalon unilateral': ('Jalón unilateral', None),
    'jalón unilateral': ('Jalón unilateral', None),
    'jalón uni': ('Jalón unilateral', None),
    'tríceps en polea trasnuca': ('Tríceps en polea trasnuca', None),
    'francess sentado': ('Francés sentado', None),
    'kaz press': ('Kaz press', None),
    'biceps en polea con barrita plana': ('Bíceps en polea', None),
    'biceps barra plana polea': ('Bíceps en polea', None),
    'bíceps en polea': ('Bíceps en polea', None),
    'curl de biceps barra': ('Bíceps en polea', 'barra'),
    'curl de biceps': ('Curl de bíceps', None),
    'biceps mancuernas': ('Curl de bíceps', None),
    'biceps barra olimpica': ('Curl con barra olímpica', None),
    'curl scott mancuerna unilateral': ('Curl Scott mancuerna unilateral', None),
}

# ---------------------------------------------------------------------------------------------
# Units: everything is kg unless the exercise is listed here (cable stacks marked in pounds)
# ---------------------------------------------------------------------------------------------

ALWAYS_LB = 0
#: Exercise -> weights at or above this value are lb, below it kg (0 = always lb).
LB_FROM = {
    'Jalón agarre neutro': ALWAYS_LB,
    'Jalón agarre abierto': ALWAYS_LB,
    'Remo gironda': ALWAYS_LB,
    'Remo gironda unilateral': ALWAYS_LB,
    'Tríceps en polea trasnuca': ALWAYS_LB,
    'Francés sentado': ALWAYS_LB,
    'Elevaciones laterales en polea': ALWAYS_LB,
    'Curl bayesian en polea (unilateral)': ALWAYS_LB,
    'Pull over': 90,
    'Jalón unilateral': 90,
    'Bíceps en polea': 80,
    'Tríceps barra W': 90,
    'Tríceps unilateral polea': 20,
    'Aperturas / cruce en polea': 40,
    'Aperturas polea': 40,
    'Abductor': 45,
}

# ---------------------------------------------------------------------------------------------
# Single-cell corrections
# ---------------------------------------------------------------------------------------------

#: Weight cell -> weight meant (typo).
WEIGHT_FIXES = {'PULL!P115': 130.0}  # Jalón 13 -> 130
#: Reps cell -> reps meant (typo).
REPS_FIXES = {'SQUAT!U10': 10}  # Aductor 40x50 -> 40x10
#: Name cell -> exercise the row really is (logged under the wrong name).
ROW_EXERCISE_FIXES = {'PULL!O105': 'Jalón agarre neutro'}  # "Dominadas c/ lastre" 135x8, 135x7
#: Weight cells written per side of the bar: the total is twice that (bar not counted).
PER_SIDE_CELLS = {'UPPER!C4', 'UPPER!E4', 'UPPER!G4', 'UPPER!C13', 'UPPER!E13', 'UPPER!G13'}
PER_SIDE_NOTE = 'x lado en la planilla (importado x2, sin barra)'
#: Weight cells of loose sets carried over from another row or week: not imported.
DISCARDED_CELLS = {
    'PULL!R175', 'PULL!T175',  # Dorsalera 15x5, 10x5 (last week's dominadas)
    'HAMSTRING!T97',           # Sentadilla pendular 120x5 (the Peso muerto row above)
    'UPPER!T42',               # Aperturas polea 17,5x10 (last week's dumbbell flyes)
}

NUMBER = re.compile(r'^\s*(\d+(?:[.,]\d+)?)\s*(.*?)\s*$')
LB_SUFFIX = re.compile(r'lbs?', re.I)
LB_NOTE = re.compile(r'\blbs?\b', re.I)


def clean(text):
    return re.sub(r'\s+', ' ', text).strip()


def number(raw):
    """Raw cell text -> (number or None, trailing text such as "lb" or "x lado")."""
    if raw is None:
        return None, ''
    found = NUMBER.match(raw)
    if not found:
        return None, raw.strip()
    return float(found.group(1).replace(',', '.')), found.group(2)


def block_date(block):
    header = block['headerCell']
    if header in DATE_FIXES:
        return DATE_FIXES[header]
    if block['headerDate'] is None:
        if header in UNDATED_BLOCKS:
            return UNDATED_BLOCKS[header]
        if any(row['sets'] for row in block['rows']):
            raise ValueError('block %s has data but no date: add it to UNDATED_BLOCKS' % header)
        return None
    shift = MONDAY_HEADERS.get((block['sheet'], block['group']), 0)
    return (datetime.date.fromisoformat(block['headerDate']) + datetime.timedelta(days=shift)).isoformat()


def unit_of(exercise, weight, weight_suffix, row_note):
    if LB_SUFFIX.fullmatch(weight_suffix) or (row_note and LB_NOTE.search(row_note)):
        return 'lb'
    if exercise in LB_FROM and weight >= LB_FROM[exercise]:
        return 'lb'
    return 'kg'


def build(blocks):
    """Parsed blocks -> (records sorted by session and order, discarded counts by reason)."""
    discarded = collections.Counter()
    sessions = collections.OrderedDict()  # (date, routineId) -> sets in sheet order
    for block in blocks:
        date = block_date(block)
        for row in block['rows']:
            if not row['sets']:
                continue
            key = clean(row['nameRaw']).lower()
            if key not in NAMES:
                raise ValueError('unknown exercise %r at %s: add it to NAMES' % (row['nameRaw'], row['nameCell']))
            exercise, variant = NAMES[key]
            if row['nameCell'] in ROW_EXERCISE_FIXES:
                exercise, variant = ROW_EXERCISE_FIXES[row['nameCell']], None
            row_note = clean(row['noteRaw']) if row['noteRaw'] else None
            for entry in row['sets']:
                weight, weight_suffix = number(entry['weightRaw'])
                reps, _ = number(entry['repsRaw'])
                if entry['weightCell'] in WEIGHT_FIXES:
                    weight = WEIGHT_FIXES[entry['weightCell']]
                if entry['repsCell'] in REPS_FIXES:
                    reps = float(REPS_FIXES[entry['repsCell']])
                if entry['weightCell'] in DISCARDED_CELLS:
                    discarded['loose set carried over from another row'] += 1
                    continue
                if weight is None and reps is None:
                    discarded['unreadable'] += 1
                    continue
                if reps is None:
                    discarded['weight without reps'] += 1
                    continue
                if weight is None:
                    discarded['reps without weight'] += 1
                    continue
                if reps == 0:
                    discarded['zero reps'] += 1
                    continue
                if reps != int(reps):
                    raise ValueError('reps are not a whole number at ' + entry['repsCell'])
                unit = unit_of(exercise, weight, weight_suffix, row_note)
                notes = [row_note, variant]
                if entry['weightCell'] in PER_SIDE_CELLS:
                    weight *= 2
                    notes.append(PER_SIDE_NOTE)
                elif weight_suffix and not LB_SUFFIX.fullmatch(weight_suffix):
                    notes.append(weight_suffix)
                sessions.setdefault((date, block['sheet'].lower()), []).append({
                    'cell': entry['weightCell'], 'exercise': exercise, 'weight': weight, 'unit': unit,
                    'reps': int(reps), 'note': '; '.join(n for n in notes if n),
                })

    records = []
    for (date, routine_id), sets in sorted(sessions.items(), key=lambda pair: pair[0]):
        day = datetime.date.fromisoformat(date)
        noon = int(datetime.datetime(day.year, day.month, day.day, NOON_UTC_HOUR,
                                     tzinfo=datetime.timezone.utc).timestamp() * 1000)
        set_numbers = collections.Counter()
        for index, item in enumerate(sets):
            set_numbers[item['exercise']] += 1
            weight = item['weight']
            record = {
                'id': 'imp-' + hashlib.sha1(item['cell'].encode('utf-8')).hexdigest()[:20],
                'date': date,
                'dayKey': DAY_KEYS[day.weekday()],
                'routineId': routine_id,
                'exercise': item['exercise'],
                'setNumber': set_numbers[item['exercise']],
                'side': 'both',
                'weight': int(weight) if weight == int(weight) else weight,
                'unit': item['unit'],
                'reps': item['reps'],
            }
            if item['note']:
                record['note'] = item['note']
            record.update(createdAt=noon + index * 1000, updatedAt=IMPORT_UPDATED_AT, deleted=False)
            records.append(record)
    return records, discarded


def check(records):
    """Fails loudly on anything the app or the Apps Script would not accept."""
    ids = set()
    for r in records:
        where = '%s %s %s #%d' % (r['date'], r['routineId'], r['exercise'], r['setNumber'])
        if r['id'] in ids:
            raise ValueError('duplicated id: ' + where)
        ids.add(r['id'])
        if not FIRST_DATE <= r['date'] <= LAST_DATE:
            raise ValueError('date out of range: ' + where)
        if not 1 <= r['reps'] <= MAX_REPS:
            raise ValueError('reps out of range: ' + where)
        if not 0 < r['weight'] <= MAX_WEIGHT:
            raise ValueError('weight out of range: ' + where)
        if len(r['exercise']) > MAX_EXERCISE_CHARS or len(r.get('note', '')) > MAX_NOTE_CHARS:
            raise ValueError('text too long: ' + where)
    per_session = collections.Counter((r['date'], r['routineId']) for r in records)
    if max(per_session.values()) >= 60:
        raise ValueError('a session has 60 sets or more: its timestamps would span over a minute')


def fmt(weight):
    return ('%g' % weight).replace('.', ',')


def print_summary(records, discarded):
    out = print
    out('Records: %d   dates %s .. %s   sessions: %d' % (
        len(records), min(r['date'] for r in records), max(r['date'] for r in records),
        len({(r['date'], r['routineId']) for r in records})))
    out('')
    out('Per routine (sets: kg / lb, sessions):')
    for routine in sorted({r['routineId'] for r in records}):
        own = [r for r in records if r['routineId'] == routine]
        out('  %-10s %5d: %4d kg / %4d lb, %2d sessions' % (
            routine, len(own), sum(r['unit'] == 'kg' for r in own), sum(r['unit'] == 'lb' for r in own),
            len({r['date'] for r in own})))
    out('  %-10s %5d: %4d kg / %4d lb' % (
        'total', len(records), sum(r['unit'] == 'kg' for r in records), sum(r['unit'] == 'lb' for r in records)))
    out('')
    out('Discarded sets: %d' % sum(discarded.values()))
    for reason, count in discarded.most_common():
        out('  %4d  %s' % (count, reason))
    out('')
    out('Per exercise (sets, units, sessions, first -> last top weight):')
    by_exercise = collections.defaultdict(list)
    for r in records:
        by_exercise[r['exercise']].append(r)
    for exercise in sorted(by_exercise, key=str.lower):
        own = by_exercise[exercise]
        first, last = min(r['date'] for r in own), max(r['date'] for r in own)

        def top(date):
            best = max((r for r in own if r['date'] == date), key=lambda r: r['weight'])
            return '%s %s %s' % (date, fmt(best['weight']), best['unit'])

        units = '/'.join('%d %s' % (sum(r['unit'] == u for r in own), u) for u in ('kg', 'lb') if any(r['unit'] == u for r in own))
        out('  %-42s %4d  %-15s %2d  %s -> %s' % (
            exercise, len(own), units, len({(r['date'], r['routineId']) for r in own}), top(first), top(last)))


def main():
    args = argparse.ArgumentParser(description='Build the history import from the gym spreadsheet.')
    args.add_argument('xlsx', help='path to the spreadsheet')
    args.add_argument('--out', default=os.path.join(HERE, 'out', 'import.json'), help='output file')
    options = args.parse_args()
    records, discarded = build(parse.parse_workbook(options.xlsx))
    check(records)
    os.makedirs(os.path.dirname(os.path.abspath(options.out)), exist_ok=True)
    with open(options.out, 'w', encoding='utf-8') as handle:
        json.dump(records, handle, ensure_ascii=False, indent=1)
        handle.write('\n')
    print_summary(records, discarded)
    print('')
    print('Wrote %d records to %s' % (len(records), options.out))


if __name__ == '__main__':
    main()
