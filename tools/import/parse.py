"""Reads the gym spreadsheet (xlsx) into session blocks. Standard library only.

Each sheet (PUSH, PULL, SQUAT, UPPER, HAMSTRING) holds two independent column groups, A-L and N-Y,
whose rows are not aligned. Inside a group a block is:

    SEMANA ... dd/mm/yyyy                    <- header row (the session date)
    #  EJERCICIO  S1 kg  S1 reps ... RIR  NOTAS
    1  Press plano  80  8  80  7 ...          <- one row per exercise, up to 4 weight/reps pairs

Nothing is interpreted here: values stay as the raw cell text, next to their cell references.
"""
import datetime
import re
import xml.etree.ElementTree as ET
import zipfile

MAIN_NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
REL_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
PKG_REL_NS = 'http://schemas.openxmlformats.org/package/2006/relationships'
NS = {'m': MAIN_NS}

SHEETS = ('PUSH', 'PULL', 'SQUAT', 'UPPER', 'HAMSTRING')
#: (group name, column offset): A-L starts at column 1, N-Y at column 14.
GROUPS = (('A-L', 0), ('N-Y', 13))
GROUP_WIDTH = 12
SET_SLOTS = 4
#: A workbook part larger than this is not a gym log; refuse it instead of parsing it.
MAX_PART_BYTES = 50 * 1024 * 1024

DATE = re.compile(r'(\d{1,2})/(\d{1,2})/(\d{4})')


def column_number(letters):
    n = 0
    for ch in letters:
        n = n * 26 + ord(ch) - 64
    return n


def column_letters(n):
    s = ''
    while n:
        n, r = divmod(n - 1, 26)
        s = chr(65 + r) + s
    return s


def _read_part(archive, name):
    if archive.getinfo(name).file_size > MAX_PART_BYTES:
        raise ValueError('workbook part is too large: ' + name)
    return ET.fromstring(archive.read(name))


def load(path):
    """Workbook -> {sheet name: {(row, column): raw text}} for every non-empty cell."""
    with zipfile.ZipFile(path) as archive:
        shared = []
        if 'xl/sharedStrings.xml' in archive.namelist():
            for item in _read_part(archive, 'xl/sharedStrings.xml').findall('m:si', NS):
                shared.append(''.join(t.text or '' for t in item.iter('{%s}t' % MAIN_NS)))
        rels = {
            rel.get('Id'): rel.get('Target')
            for rel in _read_part(archive, 'xl/_rels/workbook.xml.rels').iter('{%s}Relationship' % PKG_REL_NS)
        }
        sheets = {}
        for sheet in _read_part(archive, 'xl/workbook.xml').find('m:sheets', NS):
            target = rels[sheet.get('{%s}id' % REL_NS)].lstrip('/')
            part = target if target.startswith('xl/') else 'xl/' + target
            cells = {}
            for cell in _read_part(archive, part).iter('{%s}c' % MAIN_NS):
                kind = cell.get('t')
                value = cell.find('m:v', NS)
                if kind == 'inlineStr':
                    text = ''.join(t.text or '' for t in cell.iter('{%s}t' % MAIN_NS))
                elif value is None or value.text is None:
                    continue
                elif kind == 's':
                    text = shared[int(value.text)]
                else:
                    text = value.text
                    if kind is None and re.fullmatch(r'-?\d+\.0', text):
                        text = text[:-2]
                ref = re.fullmatch(r'([A-Z]+)(\d+)', cell.get('r'))
                if text.strip() == '':
                    continue
                cells[(int(ref.group(2)), column_number(ref.group(1)))] = text
            sheets[sheet.get('name')] = cells
    return sheets


def parse_sheet(name, cells):
    """Cells of one sheet -> list of blocks, each with its header and its exercise rows."""
    blocks = []
    last_row = max(row for row, _ in cells)
    for group, offset in GROUPS:
        current = None
        for row in range(1, last_row + 1):
            def cell(k):
                return cells.get((row, offset + k))

            def ref(k):
                return '%s!%s%d' % (name, column_letters(offset + k), row)

            if all(cell(k) is None for k in range(1, GROUP_WIDTH + 1)):
                continue
            first, second = cell(1), cell(2)
            if first and 'SEMANA' in first.upper():
                current = {'sheet': name, 'group': group, 'headerCell': ref(1), 'headerRaw': first,
                           'headerDate': None, 'hasColumnHeader': False, 'rows': []}
                found = DATE.search(first)
                if found:
                    try:
                        current['headerDate'] = datetime.date(
                            int(found.group(3)), int(found.group(2)), int(found.group(1))).isoformat()
                    except ValueError:
                        pass
                blocks.append(current)
                continue
            if second and second.strip().upper() == 'EJERCICIO':
                # A column-header row with no SEMANA row above it starts a block without a date.
                if current is None or current['rows'] or current['hasColumnHeader']:
                    current = {'sheet': name, 'group': group, 'headerCell': ref(1), 'headerRaw': None,
                               'headerDate': None, 'hasColumnHeader': False, 'rows': []}
                    blocks.append(current)
                current['hasColumnHeader'] = True
                continue
            if second is None or current is None:
                continue  # month banners and other loose text
            entry = {'nameCell': ref(2), 'nameRaw': second, 'noteRaw': cell(12), 'sets': []}
            for slot in range(SET_SLOTS):
                weight, reps = cell(3 + 2 * slot), cell(4 + 2 * slot)
                if weight is None and reps is None:
                    continue
                entry['sets'].append({'slot': slot + 1, 'weightCell': ref(3 + 2 * slot), 'weightRaw': weight,
                                      'repsCell': ref(4 + 2 * slot), 'repsRaw': reps})
            current['rows'].append(entry)
    return blocks


def parse_workbook(path):
    """All blocks of the five routine sheets, in sheet order."""
    sheets = load(path)
    missing = [name for name in SHEETS if name not in sheets]
    if missing:
        raise ValueError('sheets not found in the workbook: ' + ', '.join(missing))
    blocks = []
    for name in SHEETS:
        blocks += parse_sheet(name, sheets[name])
    return blocks
