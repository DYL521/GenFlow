"""Offline table pages generated from the exact CSV bytes in a result archive."""
import csv
import io
import re
from html import escape
from pathlib import PurePosixPath
from zipfile import ZipFile

_TABLE_SLOT = re.compile(r'<div data-export-table="([\w.\-]+)"></div>')


def write_snapshot_tables(archive: ZipFile, html: str) -> str:
    """Use archived CSVs, so offline HTML and downloadable source always agree."""
    available = set(archive.namelist())
    rendered: set[str] = set()

    def replace(match: re.Match[str]) -> str:
        filename = match.group(1)
        source = f'tables/{filename}'
        if source not in available:
            return '<p>表格尚未生成 / Table unavailable</p>'
        target = f'table-pages/{filename}.html'
        if target not in rendered:
            # Read before opening the destination: ZipFile allows only one open writer.
            with archive.open(source) as stream:
                text = stream.read().decode('utf-8-sig')
            reader = csv.reader(io.StringIO(text))
            with archive.open(target, 'w') as page:
                def write(value: str) -> None:
                    page.write(value.encode('utf-8'))
                write('<!doctype html><html lang="zh"><meta charset="utf-8">'
                      '<meta name="viewport" content="width=device-width,initial-scale=1">'
                      f'<title>{escape(filename)}</title><style>'
                      'body{font:14px system-ui;margin:24px}table{border-collapse:collapse}'
                      'th,td{border:1px solid #ddd;padding:6px;text-align:left;white-space:pre-wrap}'
                      'th{background:#f4f6f5;position:sticky;top:0}</style>'
                      '<a href="../result-report.html">返回报告 / Back to report</a>'
                      f'<h1>{escape(filename)}</h1><a href="../{source}" download>CSV</a><table>')
                for index, row in enumerate(reader):
                    tag = 'th' if index == 0 else 'td'
                    write('<tr>' + ''.join(f'<{tag}>{escape(cell)}</{tag}>' for cell in row) + '</tr>')
                write('</table></html>')
            rendered.add(target)
        return (f'<p><a href="{target}">查看完整表格 / Full table: {escape(filename)}</a>'
                f' · <a href="{source}" download>CSV</a></p>')

    return _TABLE_SLOT.sub(replace, html)


def safe_archive_file(path, base) -> bool:
    """Reject links and files outside the project, including linked directories."""
    relative = path.relative_to(base)
    return (path.is_file() and path.resolve().is_relative_to(base.resolve())
            and not any((base / PurePosixPath(*relative.parts[:i])).is_symlink()
                        for i in range(1, len(relative.parts) + 1)))
