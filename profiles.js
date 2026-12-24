async function renderProfiles({ geoData, collegesData, ugsData, ugsCatalog, territoryNeighbors }) {
    const body = document.getElementById('profiles-body');
    const picker = document.getElementById('profiles-region');
    const download = document.getElementById('profiles-download');
    if (!picker.disabled) return;
    const territories = new Map(geoData.features.map(({ properties: p }) => [String(p.territory_id), p]));
    const orgs = new Map(collegesData.map(org => [String(org.org_id), String(org.territory_id)]));
    const profiles = new Map(ugsCatalog.map(row => [String(row.ugs_code), row.ugs_name]));
    const offerings = new Map();
    for (const row of ugsData) {
        const id = String(row.org_id);
        const territory = orgs.get(id);
        if (!territory || !row.ugs_code) continue;
        const code = String(row.ugs_code);
        profiles.set(code, row.ugs_name);
        if (!offerings.has(territory)) offerings.set(territory, new Map());
        const local = offerings.get(territory);
        if (!local.has(code)) local.set(code, new Set());
        local.get(code).add(id);
    }

    // First find all options from each origin, including those across regional borders.
    if (picker.dataset.loading) return;
    picker.dataset.loading = '1';
    let far;
    try {
        const response = await fetch('data/college_far_neighbors.json', {cache:'no-cache'});
        if (!response.ok) throw Error(response.status);
        far = await response.json();
    } catch (error) {
        delete picker.dataset.loading;
        document.getElementById('profiles-status').textContent = 'Не удалось загрузить связи до 1000 км. Обновите страницу.';
        return;
    }
    const bits = new Map([...profiles.keys()].map((code,i)=>[code,1n << BigInt(i)]));
    const local = new Map();
    for (const [tid, available] of offerings) {
        const area = String(territories.get(tid).access_area_id);
        let mask = local.get(area) || 0n;
        for (const code of available.keys()) mask |= bits.get(code);
        local.set(area,mask);
    }
    // Для дальних поясов достаточно знать, есть ли УГС хотя бы у одной организации.
    function union(ids, district) {
        let mask = 0n;
        for (const id of ids || []) {
            const area = district ? territories.get(String(id))?.access_area_id : id;
            mask |= local.get(String(area)) || 0n;
        }
        return mask;
    }
    const areas = new Map();
    for (const [id, p] of territories) {
        if (areas.has(p.access_area_id)) continue;
        const population = Number(p.access_city ? p.access_city_population_15_25 : p.population_15_25);
        const known = population > 0 && p.access_status !== 'no_road_data';
        const neighbors = territoryNeighbors[id] || {};
        const nearby = new Map();
        const destinations = new Set([id, ...(neighbors.same_access_area || []), ...(neighbors.daily || [])].map(String));
        for (const destination of destinations) {
            for (const [code, ids] of offerings.get(destination) || []) {
                nearby.set(code, (nearby.get(code) || 0) + ids.size);
            }
        }
        areas.set(p.access_area_id, { region: p.region_name, population: known ? population : 0, nearby,
            weekend:union(neighbors.weekend,true), monthly:union(neighbors.monthly,true),
            distant:union(far[p.access_area_id],false) });
    }
    const regions = [...new Set([...areas.values()].map(a => a.region))].sort((a,b) => a.localeCompare(b, 'ru'));
    for (const region of regions) picker.add(new Option(region, region));
    const buttons = [...document.querySelectorAll('[data-profile-sort]')];
    const number = new Intl.NumberFormat('ru-RU');
    const percent = new Intl.NumberFormat('ru-RU', { style: 'percent', maximumFractionDigits: 1 });
    const metrics = ['regions', 'areas', 'organizations', 'daily','weekend','monthly','distant','none','choice'];
    let order = 'daily';
    let direction = -1;
    let rows = [];
    let totals;
    function summarize(region) {
        const included = [...areas.values()].filter(a => !region || a.region === region);
        const population = included.reduce((sum,a) => sum + a.population, 0);
        const selected = new Set([...territories].filter(([,p]) => !region || p.region_name === region).map(([id]) => id));
        const organizations = [...orgs.values()].filter(id => selected.has(id)).length;
        const totals = { regions: region ? 1 : regions.length, areas: included.length, organizations, daily: population, weekend: population, monthly: population, distant: population, none: population, choice: population };
        const rows = [...profiles].map(([code, name]) => {
            const localRegions = new Set(), localAreas = new Set();
            let count = 0;
            const zones = {daily:0, weekend:0, monthly:0, distant:0, none:0, choice:0};
            const bit = bits.get(code);
            for (const id of selected) {
                const ids = offerings.get(id)?.get(code);
                if (!ids) continue;
                const p = territories.get(id);
                localRegions.add(p.region_name);
                localAreas.add(p.access_area_id);
                count += ids.size;
            }
            for (const area of included) {
                const options = area.nearby.get(code) || 0;
                const zone = options ? 'daily' : (area.weekend & bit) ? 'weekend'
                    : (area.monthly & bit) ? 'monthly' : (area.distant & bit) ? 'distant' : 'none';
                zones[zone] += area.population;
                if (options >= 2) zones.choice += area.population;
            }
            return { code, name, regions: localRegions.size, areas: localAreas.size, organizations: count, ...zones };
        });
        return {rows, totals, population, organizations, included};
    }
    window.regionProfiles = summarize;
    window.dispatchEvent(new Event('region-profiles-ready'));
    function calculate() {
        const region = picker.value;
        const result = summarize(region);
        const {population, organizations, included} = result;
        rows = result.rows;
        totals = result.totals;
        document.getElementById('profiles-regions-heading').hidden = Boolean(region);
        document.getElementById('profile-presence').colSpan = region ? 2 : 3;
        if (region && order === 'regions') { order = 'daily'; direction = -1; }
        document.getElementById('profiles-status').textContent =
            `Колледжей и филиалов: ${number.format(organizations)}. В расчёте доступности учтено ${number.format(population)} жителей 15–25 лет на ${included.filter(a => a.population).length} из ${included.length} территорий.`;
        draw();
    }
    function draw() {
        rows.sort((a,b) => direction * (a[order] - b[order]) || a.code.localeCompare(b.code));
        body.replaceChildren();
        for (const item of rows) {
            const row = body.insertRow();
            row.insertCell().textContent = item.code;
            row.insertCell().textContent = item.name;
            for (const key of metrics) {
                if (picker.value && key === 'regions') continue;
                const cell = row.insertCell();
                if (!totals[key]) { cell.textContent = '—'; continue; }
                const share = document.createElement('strong');
                share.textContent = percent.format(item[key] / totals[key]);
                cell.append(share, document.createElement('br'), number.format(item[key]));
            }
        }
        for (const button of buttons) {
            button.closest('th').setAttribute('aria-sort', button.dataset.profileSort === order
                ? (direction === 1 ? 'ascending' : 'descending') : 'none');
        }
    }
    for (const button of buttons) button.addEventListener('click', () => {
        direction = button.dataset.profileSort === order ? -direction : -1;
        order = button.dataset.profileSort;
        draw();
    });
    function downloadProfiles(region, rows, totals) {
        const labels = ['Регионов', 'Муниципалитетов', 'Колледжей и филиалов', 'До 50 км включительно', 'Свыше 50 до 150 км', 'Свыше 150 до 400 км', 'Свыше 400 до 1000 км', 'Нет в пределах 1000 км', 'Два и более до 50 км'];
        const table = [['Территория', 'Код УГС', 'УГС', 'Учтено жителей 15–25 лет',
            ...labels.flatMap(label => [label, label + ', %'])]];
        for (const row of rows) {
            table.push([region || 'Россия', row.code, row.name, totals.daily,
                ...metrics.flatMap(key => totals[key] ? [row[key], (100 * row[key] / totals[key]).toFixed(4).replace('.', ',')] : ['', ''])]);
        }
        const csv = table.map(row => row.map(value => '"' + String(value).replaceAll('"', '""') + '"').join(';')).join('\r\n');
        const link = document.createElement('a');
        link.href = URL.createObjectURL(new Blob(['\ufeff', csv], {type: 'text/csv;charset=utf-8'}));
        link.download = 'УГС — ' + (region || 'Россия') + '.csv';
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    }
    window.downloadRegionProfiles = region => {
        const result = summarize(region);
        downloadProfiles(region, result.rows, result.totals);
    };
    download.addEventListener('click', () => downloadProfiles(picker.value, rows, totals));
    picker.addEventListener('change', calculate);
    calculate();
    picker.disabled = download.disabled = false;
}

if (window.SpoMapData) renderProfiles(window.SpoMapData);
window.addEventListener('spo-data-ready', () => renderProfiles(window.SpoMapData));
window.addEventListener('spo-data-error', () => {
    document.getElementById('profiles-status').textContent = 'Не удалось загрузить данные.';
});
