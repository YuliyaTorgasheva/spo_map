const tileBands = [
    {min:30, label:'30 и выше', color:'#641b0e', lightText:true},
    {min:28, label:'28–30', color:'#983012', lightText:true},
    {min:26, label:'26–28', color:'#c34b12', lightText:true},
    {min:23, label:'23–26', color:'#f58b3d'},
    {min:20, label:'20–23', color:'#ffc56d'},
    {min:-Infinity, label:'Менее 20', color:'#fff1d6'}
];
const missing = { color: '#e3e3e3', label: 'Нет значения' };
const number = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });

function paint(element, { color, lightText }) {
    element.style.backgroundColor = color;
    element.style.color = lightText ? '#fff' : '#141d30';
}

function renderScale(id, scale) {
    const element = document.getElementById(id);
    for (const band of scale) {
        const item = document.createElement('span');
        paint(item, band);
        item.textContent = band.range ? band.label + ' · ' + band.range : band.label;
        element.append(item);
    }
}

export async function renderRegionTiles(regions, selectRegion) {
    const status = document.getElementById('region-tiles-status');
    const grid = document.getElementById('region-tiles');
    try {
        const response = await fetch('data/region_tile_layout.json', { cache: 'no-cache' });
        if (!response.ok) throw new Error('HTTP ' + response.status);
        const layout = await response.json();
        const byName = new Map(regions.map((region) => [region.name, region]));
        grid.style.gridTemplateColumns = `repeat(${Math.max(...layout.map(tile => tile.column))}, minmax(54px, 1fr))`;
        for (const tile of layout) {
            const region = byName.get(tile.name);
            if (!region) continue;
            const score = region.meanAccessibility === null ? '—' : number.format(region.meanAccessibility);
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'region-tile';
            button.style.gridColumn = tile.column;
            button.style.gridRow = tile.row;
            const coverage = region.partialCoverageLabel
                ? ` Охват: ${region.partialCoverageLabel} известных жителей 15–25 лет.`
                : '';
            const detail = `${region.name}. УГС в регионе: ${region.index}. Средняя доступность: ${score === '—' ? 'нет оценки' : score + ' взвешенных УГС на жителя 15–25 лет'}.${coverage}`;
            button.title = detail;
            button.setAttribute('aria-label', detail + ' Открыть карточку региона.');

            const band = region.meanAccessibility === null ? missing
                : tileBands.find(b => region.meanAccessibility >= b.min);
            paint(button, band);
            const label = document.createElement('strong');
            label.textContent = tile.label;
            const value = document.createElement('span');
            value.textContent = score;
            button.append(label, value);
            button.addEventListener('click', () => selectRegion(region.name));
            grid.append(button);
        }
        const scale = [...tileBands];
        if (regions.some(region => region.meanAccessibility === null)) scale.push(missing);
        renderScale('region-tiles-access-scale', scale);
        document.getElementById('region-tiles-wrap').hidden = false;
        status.hidden = true;
    } catch (error) {
        console.error(error);
        status.textContent = 'Не удалось загрузить раскладку плиточной карты.';
    }
}
