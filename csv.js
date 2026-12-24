export function csvText(rows) {
    const quote = value => {
        let text = typeof value === 'number' ? String(value).replace('.', ',') : String(value ?? '');
        if (typeof value === 'string' && /^\s*[=+@-]/.test(text)) text = "'" + text;
        return '"' + text.replaceAll('"', '""') + '"';
    };
    return '\ufeff' + rows.map(row => row.map(quote).join(';')).join('\r\n');
}

export function saveCsv(filename, rows) {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([csvText(rows)], {type:'text/csv;charset=utf-8'}));
    link.download = filename;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}
