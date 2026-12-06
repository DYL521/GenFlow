import io
import zipfile

import pytest

from services.report_snapshot import safe_archive_file, write_snapshot_tables


@pytest.fixture(autouse=True)
def setup_db():
    """Pure archive tests need no database."""


def test_offline_table_includes_rows_beyond_browser_page_and_escapes_cells():
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, 'w', zipfile.ZIP_DEFLATED) as archive:
        archive.writestr('tables/data.csv', 'gene,value\n' + '\n'.join(f'gene{i},{i}' for i in range(200)) + '\n<script>,"a,b"')
        html = write_snapshot_tables(archive, '<div data-export-table="data.csv"></div><div data-export-table="missing.csv"></div>')
        assert 'table-pages/data.csv.html' in html
        assert 'Table unavailable' in html
        table = archive.read('table-pages/data.csv.html').decode()
        assert 'gene199' in table
        assert '&lt;script&gt;' in table
        assert '<script>' not in table
        assert 'a,b' in table
        assert 'data-export-table' not in html


def test_duplicate_table_references_share_one_page():
    with zipfile.ZipFile(io.BytesIO(), 'w') as archive:
        archive.writestr('tables/a.csv', 'x\n1')
        write_snapshot_tables(archive, '<div data-export-table="a.csv"></div>' * 2)
        assert archive.namelist().count('table-pages/a.csv.html') == 1


def test_archive_excludes_symlinked_files_and_directories(tmp_path):
    base = tmp_path / 'project'
    base.mkdir()
    real = base / 'a.csv'
    real.write_text('x')
    assert safe_archive_file(real, base)
    link = base / 'link.csv'
    link.symlink_to(real)
    assert not safe_archive_file(link, base)
    outside = tmp_path / 'outside'
    outside.mkdir()
    (outside / 'secret.csv').write_text('secret')
    (base / 'linked').symlink_to(outside)
    assert not safe_archive_file(base / 'linked/secret.csv', base)
