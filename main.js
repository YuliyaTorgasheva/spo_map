import { initColleges, renderNearbyColleges, collegeLocations, bindUgsSearch } from './colleges.js?v=28';
import { AVAILABILITY_GRADES, AVAILABILITY_GROUPS, availabilityGroup } from './availability.js?v=9';

let map;
let selectedMunicipalityId = null;
const INITIAL_VIEW = { center: [78, 62], zoom: 2.15 };
const regionFilter = document.getElementById('map-region-filter');
const municipalityFilter = document.getElementById('map-municipality-filter');
const groupFilter = document.getElementById('map-group-filter');
const fullscreenCard = document.getElementById('fullscreen-card');
fullscreenCard.querySelector('button').addEventListener('click', () => {
    fullscreenCard.hidden = true;
    map.getCanvas().focus();
});
const distanceFilterLimits = [50, 150, 400];
let appliedUgs = [];

function createMap() {
    return new window.maplibregl.Map({
        container: 'map',
        attributionControl: false,
        locale: {
            'FullscreenControl.Enter': 'Развернуть карту на весь экран',
            'FullscreenControl.Exit': 'Выйти из полноэкранного режима',
        },
        style: {
            version: 8,
            sources: {},
            layers: [{
                id: 'background',
                type: 'background',
                paint: { 'background-color': '#eef2f8' },
            }],
        },
        ...INITIAL_VIEW,
    });
}

let collegesData = [];
let ugsData = [];
let ugsCatalog = [];
let territoryNeighbors = {};
let geoData = { type: 'FeatureCollection', features: [] };
let territoryUGSMap = {};
const territoryToMuniLabel = new Map();
let mapReady = false;
let dataReady = false;
let layersReady = false;

function tid(v) {
    return v == null ? '' : String(v);
}

function municipalityLabel(props) {
    const name = props.municipal_district_name_short || '—';
    return props.municipal_district_type ? `${name} (${props.municipal_district_type})` : name;
}

const NO_NEARBY_SPO_COLOR = '#936421';
const NO_ROAD_COLOR = '#727c83';
const SELECTED_MUNICIPALITY_COLOR = '#393432';
const FILL_OPACITY = 0.48;
function showFilterMatches(ids, count) {
    const active = ids !== null;
    const match = active ? ['in', ['get', 'territory_id'], ['literal', ids]] : null;
    map.setPaintProperty('mun-polygons', 'fill-opacity', active ? ['case', match, FILL_OPACITY, 0.04] : FILL_OPACITY);
    for (const layer of ['mun-no-road-outline', 'mun-no-nearby-spo-outline']) {
        map.setPaintProperty(layer, 'line-opacity', active ? ['case', match, 1, 0.1] : 1);
    }
    map.setFilter('mun-filter-outline', match);
    map.setLayoutProperty('mun-filter-outline', 'visibility', active ? 'visible' : 'none');
    const status = document.getElementById('map-filter-status');
    status.hidden = !active;
    status.textContent = active && count
        ? `Найдено территорий: ${count}. Они выделены тёмным контуром.`
        : 'По выбранным условиям территорий не найдено.';
}

const MOSCOW_COMPARISON_REGIONS = new Set([
    'Московская область', 'Тверская область', 'Ярославская область',
    'Владимирская область', 'Рязанская область', 'Тульская область',
    'Калужская область', 'Смоленская область',
]);
const muniScore = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 4 });

function neighborsByBand(neighborsData, band) {
    const legacy = { daily: '0-50', weekend: '51-100', monthly: '101-400' };
    const raw = (neighborsData && (neighborsData[band] || neighborsData[legacy[band]])) || [];
    return raw.map(tid);
}

function hasOrg(u) {
    return u && u.org_id && String(u.org_id) !== 'null' && String(u.org_id) !== 'nan';
}

const infoPlaceholder = document.getElementById('info-placeholder').cloneNode(true);

function collegeWebsite(value) {
    const raw = String(value ?? '').trim();
    if (!raw) return '—';
    try {
        const url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
        if (/^(?:https?:\/\/)?[^/?#]+(?:[/?#].*)?$/i.test(raw) && !/\s|\\/.test(raw)
            && !/^(?!https?:)[a-z][a-z0-9+.-]*:/i.test(raw)
            && url.hostname.includes('.') && !url.username && !url.password) {
            const link = document.createElement('a');
            link.href = url.href;
            link.target = '_blank';
            link.rel = 'noopener noreferrer';
            link.textContent = 'сайт';
            return link.outerHTML;
        }
    } catch {
        // В мониторинге встречаются также текстовые значения.
    }
    const text = document.createElement('span');
    text.textContent = raw;
    return text.outerHTML;
}

function setMapStatus(text) {
    const el = document.getElementById('map-loading');
    if (!el) return;
    if (!text) {
        el.hidden = true;
        return;
    }
    el.hidden = false;
    el.textContent = text;
}

function allUgsNames() {
    if (ugsCatalog.length) {
        return ugsCatalog
            .map((u) => u.ugs_name)
            .filter((n) => n && n !== 'nan')
            .sort((a, b) => a.localeCompare(b, 'ru'));
    }
    const names = new Set();
    ugsData.forEach((u) => {
        if (u.ugs_name && u.ugs_name !== 'nan') names.add(u.ugs_name);
    });
    return [...names].sort((a, b) => a.localeCompare(b, 'ru'));
}

function tryInitLayers() {
    if (!mapReady || !dataReady || layersReady) return;
    if (!map.getSource) return;
    addMunicipalityLayers();
    filterMunicipalities();
    layersReady = true;
    setMapStatus('');
    map.resize();
    map.addSource('reference-map', {
        type: 'raster',
        tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
        tileSize: 256,
        maxzoom: 19,
        attribution: '<a href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</a>',
    });
    map.addLayer({
        id: 'reference-map',
        type: 'raster',
        source: 'reference-map',
    }, 'mun-polygons');
}

setMapStatus('Загрузка данных…');
try {
    map = createMap();
    map.addControl(new window.maplibregl.FullscreenControl({
        container: document.querySelector('.map-layout__map'),
    }), 'top-right');
    window.spoMap = map;
    map.once('load', () => {
        mapReady = true;
        try {
            tryInitLayers();
        } catch (error) {
            console.error(error);
            setMapStatus('Не удалось отобразить муниципалитеты на карте.');
        }
    });
} catch (error) {
    console.error(error);
    setMapStatus('Не удалось запустить карту. Проверьте поддержку WebGL в браузере.');
}

Promise.all([
    fetch('data/colleges.json', { cache: 'no-cache' }).then((r) => {
        if (!r.ok) throw new Error('colleges.json ' + r.status);
        return r.json();
    }),
    fetch('data/ugs.json', { cache: 'no-cache' }).then((r) => {
        if (!r.ok) throw new Error('ugs.json ' + r.status);
        return r.json();
    }),
    fetch('data/territory_neighbors.json', { cache: 'no-cache' }).then((r) => {
        if (!r.ok) throw new Error('territory_neighbors.json ' + r.status);
        return r.json();
    }),
    fetch('data/municipalities.geojson', { cache: 'no-cache' }).then((r) => {
        if (!r.ok) throw new Error('municipalities.geojson ' + r.status);
        return r.json();
    }),
    fetch('data/ugs_catalog.json', { cache: 'no-cache' })
        .then((r) => (r.ok ? r.json() : []))
        .catch(() => []),
])
    .then(([colleges, ugs, neighbors, geoJSON, catalog]) => {
        collegesData = colleges;
        ugsData = (ugs || []).filter(hasOrg);
        ugsCatalog = catalog || [];
        territoryNeighbors = neighbors;
        geoData = geoJSON;
        const collegeTerritories = new Set(collegesData.map((college) => tid(college.territory_id)));
        for (const { properties: props } of geoData.features) {
            props.availability_group = availabilityGroup(
                props.transport_weighted_ugs, props.access_status
            ).id;
            props.nearest_spo_band = null;
            if (props.access_status === 'no_road_data' || !(props.transport_weighted_ugs > 0)) continue;
            const neighbors = territoryNeighbors[tid(props.territory_id)];
            const hasColleges = (band) => neighborsByBand(neighbors, band).some((id) => collegeTerritories.has(id));
            if (props.access_status !== 'no_spo_50km') props.nearest_spo_band = 50;
            else if (hasColleges('weekend')) props.nearest_spo_band = 150;
            else if (hasColleges('monthly')) props.nearest_spo_band = 400;
            else props.nearest_spo_band = 1000;
        }


        try {
            initColleges(collegesData, ugsData, geoData, ugsCatalog, collegeWebsite, territoryNeighbors);
        } catch (error) {
            console.error('Ошибка вкладки «Охват и конкуренция между колледжами»', error);
            document.getElementById('college-status').textContent = 'Не удалось построить таблицу колледжей. Карты загружаются отдельно.';
        }
        window.SpoMapData = { collegesData, ugsData, territoryNeighbors, geoData, ugsCatalog };
        window.dispatchEvent(new CustomEvent('spo-data-ready'));

        ugsData.forEach((u) => {
            if (!u.ugs_name || u.ugs_name === 'nan') return;
            const id = tid(u.territory_id);
            if (!territoryUGSMap[id]) territoryUGSMap[id] = new Set();
            territoryUGSMap[id].add(u.ugs_name);
        });

        geoData.features.forEach((f) => {
            const p = f.properties;
            const id = tid(p.territory_id);
            p.territory_id = id;
            territoryToMuniLabel.set(id, municipalityLabel(p));
            const neighbors = territoryNeighbors[id];
            const daily = [...neighborsByBand(neighbors, 'same_access_area'), ...neighborsByBand(neighbors, 'daily')];
            const found = new Set(territoryUGSMap[id] || []);
            daily.forEach((nid) => {
                const set = territoryUGSMap[nid];
                if (set) set.forEach((name) => found.add(name));
            });
            p.ugsCount = found.size;
        });

        dataReady = true;
        fillUgsDropdown();
        const regions = [...new Set(geoData.features.map((f) => f.properties.region_name).filter(Boolean))];
        regions.sort((a, b) => a.localeCompare(b, 'ru'));
        regionFilter.append(...regions.map((region) => new Option(region, region)));
        regionFilter.disabled = false;
        groupFilter.append(...AVAILABILITY_GROUPS.map(({ label, id }) => new Option(label, id)));
        groupFilter.append(new Option('Нет доступных УГС', 'no_accessible_ugs'));
        groupFilter.append(...distanceFilterLimits.map((km) => new Option(`СПО только дальше ${km} км`, String(km))));
        groupFilter.disabled = false;
        fillMunicipalityFilter();
        tryInitLayers();
    })
    .catch((err) => {
        console.error(err);
        window.dispatchEvent(new Event('spo-data-error'));
        setMapStatus('Не удалось загрузить данные карты.');
        const retry = document.createElement('button');
        retry.type = 'button';
        retry.className = 'btn btn--secondary';
        retry.textContent = 'Повторить загрузку';
        retry.addEventListener('click', () => window.location.reload());
        document.getElementById('map-loading').append(retry);
    });

function fillUgsDropdown() {
    const box = document.getElementById('ugs-checkboxes');
    if (!box) return;
    box.innerHTML = '';
    const names = allUgsNames();
    const codes = new Map((ugsCatalog.length ? ugsCatalog : ugsData).map(row => [row.ugs_name, row.ugs_code]));
    names.forEach((name) => {
        const label = document.createElement('label');
        const checkbox = document.createElement('input');
        checkbox.type = 'checkbox';
        checkbox.value = name;
        label.appendChild(checkbox);
        label.appendChild(document.createTextNode(' ' + [codes.get(name), name].filter(Boolean).join(' · ')));
        box.appendChild(label);
    });
    bindUgsSearch(document.getElementById('ugs-search'), box, document.getElementById('ugs-empty'));
}

function filterMunicipalities() {
    if (!map?.getLayer('mun-polygons')) return;
    if (!appliedUgs.length && !regionFilter.value && !municipalityFilter.value && !groupFilter.value) {
        showFilterMatches(null, 0);
        return;
    }
    const ids = [];
    geoData.features.forEach((f) => {
        const id = tid(f.properties.territory_id);
        if (regionFilter.value && f.properties.region_name !== regionFilter.value) return;
        if (municipalityFilter.value && id !== municipalityFilter.value) return;
        if (groupFilter.value) {
            const distance = Number(groupFilter.value);
            const matches = groupFilter.value === 'no_accessible_ugs'
                ? f.properties.availability_group === 'poor' && f.properties.transport_weighted_ugs === 0
                : distanceFilterLimits.includes(distance)
                    ? f.properties.nearest_spo_band > distance
                    : f.properties.availability_group === groupFilter.value;
            if (!matches) return;
        }
        if (!appliedUgs.length) {
            ids.push(id);
            return;
        }
        const neighbors = territoryNeighbors[id];
        const relevant = [id, ...neighborsByBand(neighbors, 'same_access_area'), ...neighborsByBand(neighbors, 'daily')];
        const has = relevant.some((nid) => {
            const set = territoryUGSMap[nid];
            return set && appliedUgs.some((name) => set.has(name));
        });
        if (has) ids.push(id);
    });
    const matched = new Set(ids);
    const areas = new Set(geoData.features
        .filter(f => matched.has(tid(f.properties.territory_id)))
        .map(f => f.properties.access_area_id));
    showFilterMatches(ids, areas.size);
}

function fillMunicipalityFilter() {
    const region = regionFilter.value;
    const options = geoData.features
        .filter((f) => !region || f.properties.region_name === region)
        .map(({ properties: p }) => {
            const label = municipalityLabel(p);
            return new Option(region ? label : `${label}, ${p.region_name}`, p.territory_id);
        });
    options.sort((a, b) => a.text.localeCompare(b.text, 'ru'));
    municipalityFilter.replaceChildren(new Option('Все муниципалитеты', ''), ...options);
    municipalityFilter.disabled = false;
}

function focusSelectedTerritory() {
    filterMunicipalities();
    if (!layersReady) return;
    const region = regionFilter.value;
    const municipality = municipalityFilter.value;
    if (municipality) {
        selectMunicipality(municipality);
        return;
    }
    highlightMunicipality(null);
    document.getElementById('info').replaceChildren(infoPlaceholder.cloneNode(true));
    const table = document.getElementById('colleges-table');
    table.hidden = true;
    table.replaceChildren();
    if (region) {
        fitTerritory(geoData.features.filter(({ properties }) => properties.region_name === region));
    } else {
        map.easeTo(INITIAL_VIEW);
    }
}

function highlightMunicipality(id) {
    if (selectedMunicipalityId === id) return;
    selectedMunicipalityId = id;
    if (id === null) fullscreenCard.hidden = true;
    const selection = ['==', ['get', 'territory_id'], id ?? ''];
    map.setFilter('mun-selected-halo', selection);
    map.setFilter('mun-selected-outline', selection);
}

function selectMunicipality(id, clickLocation) {
    const feature = geoData.features.find(({ properties }) => tid(properties.territory_id) === id);
    if (!feature) return;
    highlightMunicipality(id);
    fitTerritory([feature], clickLocation);
    showMunicipality(feature.properties, Boolean(clickLocation));
}

function fitTerritory(features, clickLocation) {
    const bounds = new window.maplibregl.LngLatBounds();
    const wrapped = new window.maplibregl.LngLatBounds();
    const extend = (coordinates) => {
        if (typeof coordinates[0] === 'number') {
            const [lon, lat] = coordinates;
            bounds.extend([lon, lat]);
            wrapped.extend([lon < 0 ? lon + 360 : lon, lat]);
        } else {
            coordinates.forEach(extend);
        }
    };
    features.forEach((f) => {
        if (f.geometry) extend(f.geometry.coordinates);
    });
    if (!bounds.isEmpty()) {
        const width = (b) => b.getEast() - b.getWest();
        const area = width(wrapped) < width(bounds) ? wrapped : bounds;
        const options = { padding: 48, maxZoom: 13 };
        // При клике с близкого плана сохраняем текущий масштаб и центрируем точку клика.
        if (clickLocation && map.cameraForBounds(area, options)?.zoom < map.getZoom()) {
            map.easeTo({ center: clickLocation });
        } else {
            map.fitBounds(area, options);
        }
    }
}

const collegeToggle = document.getElementById('college-layer-toggle');
let mappedColleges;
function updateCollegeLayer() {
    if (!map?.getLayer('college-points')) return;
    if (collegeToggle.checked) {
        mappedColleges = collegeLocations(appliedUgs);
        map.getSource('college-points').setData(mappedColleges.data);
    }
    map.setLayoutProperty('college-points', 'visibility', collegeToggle.checked ? 'visible' : 'none');
}
collegeToggle.addEventListener('change', updateCollegeLayer);

function addMunicipalityLayers() {
    geoData.features.forEach((f, i) => {
        f.id = tid(f.properties.territory_id) || i;
    });

    if (map.getLayer('mun-polygons')) map.removeLayer('mun-polygons');
    if (map.getSource('municipalities')) map.removeSource('municipalities');

    map.addSource('municipalities', {
        type: 'geojson',
        data: geoData,
        promoteId: 'territory_id',
    });

    map.addLayer({
        id: 'mun-polygons',
        type: 'fill',
        source: 'municipalities',
        paint: {
            'fill-color': ['match', ['get', 'availability_group'],
                ...AVAILABILITY_GRADES.flatMap(({ id, color }) => [id, color]), NO_ROAD_COLOR],
            'fill-opacity': FILL_OPACITY,
            'fill-outline-color': ['case', ['boolean', ['feature-state', 'hover'], false], SELECTED_MUNICIPALITY_COLOR, 'rgba(65, 55, 48, 0.6)'],
        },
    });
    map.addLayer({
        id: 'mun-filter-outline',
        type: 'line',
        source: 'municipalities',
        layout: { visibility: 'none' },
        paint: { 'line-color': '#615650', 'line-width': 1.4 },
    });
    map.addLayer({
        id: 'mun-no-road-outline',
        type: 'line',
        source: 'municipalities',
        filter: ['==', ['get', 'access_status'], 'no_road_data'],
        paint: { 'line-color': NO_ROAD_COLOR, 'line-width': 1.4, 'line-dasharray': [2, 2] },
    });

    map.addLayer({
        id: 'mun-no-nearby-spo-outline',
        type: 'line',
        source: 'municipalities',
        filter: ['all', ['==', ['get', 'access_status'], 'no_spo_50km'],
            ['>', ['number', ['get', 'transport_weighted_ugs'], 0], 0]],
        paint: { 'line-color': NO_NEARBY_SPO_COLOR, 'line-width': 1, 'line-dasharray': [3, 2] },
    });


    // A light casing keeps the boundary visible over both terrain and dark fills.
    const selectedBoundary = {
        type: 'line',
        source: 'municipalities',
        filter: ['==', ['get', 'territory_id'], ''],
        layout: { 'line-join': 'round', 'line-cap': 'round' },
    };
    map.addLayer({
        ...selectedBoundary,
        id: 'mun-selected-halo',
        paint: {
            'line-color': '#fffaf3', 'line-opacity': 0.85, 'line-blur': 0.6,
            'line-width': ['interpolate', ['linear'], ['zoom'], 4, 4.5, 11, 3.2],
        },
    });
    map.addLayer({
        ...selectedBoundary,
        id: 'mun-selected-outline',
        paint: {
            'line-color': SELECTED_MUNICIPALITY_COLOR,
            'line-width': ['interpolate', ['linear'], ['zoom'], 4, 2.2, 11, 1.35],
        },
    });

    let hoveredMunId = null;
    map.on('mousemove', 'mun-polygons', (e) => {
        map.getCanvas().style.cursor = 'pointer';
        if (!e.features.length) return;
        const id = e.features[0].id;
        if (hoveredMunId !== id) {
            if (hoveredMunId != null) {
                map.setFeatureState({ source: 'municipalities', id: hoveredMunId }, { hover: false });
            }
            hoveredMunId = id;
            map.setFeatureState({ source: 'municipalities', id }, { hover: true });
        }
    });
    map.on('mouseleave', 'mun-polygons', () => {
        map.getCanvas().style.cursor = '';
        if (hoveredMunId != null) {
            map.setFeatureState({ source: 'municipalities', id: hoveredMunId }, { hover: false });
        }
        hoveredMunId = null;
    });

    map.addSource('college-points', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    map.addLayer({
        id: 'college-points', source: 'college-points', type: 'circle',
        layout: { visibility: 'none' },
        paint: {
            'circle-color': '#004d64', 'circle-stroke-color': '#fff', 'circle-stroke-width': 1,
            'circle-radius': ['interpolate', ['linear'], ['zoom'], 2, 2.5, 8, 5, 14, 8],
        },
    });
    collegeToggle.disabled = false;
    updateCollegeLayer();
    map.on('click', 'college-points', (event) => {
        if (event.features.length) mappedColleges?.open(event.features[0].properties.key);
    });
    map.on('click', 'mun-polygons', (e) => {
        if (collegeToggle.checked && map.queryRenderedFeatures(e.point, { layers: ['college-points'] }).length) return;
        if (!e.features.length) return;
        selectMunicipality(tid(e.features[0].properties.territory_id), e.lngLat);
    });

    if (!document.getElementById('map-legend')) {
        const legend = document.createElement('details');
        const narrowScreen = window.matchMedia('(max-width: 960px)');
        legend.open = !narrowScreen.matches;
        narrowScreen.addEventListener('change', event => { legend.open = !event.matches; });
        legend.id = 'map-legend';
        legend.innerHTML = `
            <summary>Легенда</summary>
            <h4>Индекс обеспеченности</h4>
            ${[...AVAILABILITY_GRADES].reverse().map(({ color, label, range }) => `<div class="legend-row"><span class="legend-swatch" style="background:${color};opacity:${FILL_OPACITY}"></span> ${label} · ${range}</div>`).join('')}
            <div class="legend-row"><span class="legend-swatch" style="background:transparent;border:2px dashed ${NO_NEARBY_SPO_COLOR}"></span> СПО только дальше 50 км</div>
            <div class="legend-row"><span class="legend-swatch legend-swatch--no-road"></span> Нет данных о дорожных связях</div>
        `;
        document.querySelector('.map-layout__map').appendChild(legend);
    }
}

function showMunicipality(props, reveal = true) {
    const info = document.getElementById('info');
    const clickedTid = tid(props.territory_id);
    const neighborsData = territoryNeighbors[clickedTid] || {};
    const localIds = [clickedTid, ...neighborsByBand(neighborsData, 'same_access_area')];
    const localSet = new Set(localIds);
    const neighborDailyIds = neighborsByBand(neighborsData, 'daily');
    const neighborWeekendIds = neighborsByBand(neighborsData, 'weekend');
    const dailySet = new Set(neighborDailyIds);
    const weekendSet = new Set(neighborWeekendIds);

    const foundUGSSet = new Set();
    [...localIds, ...neighborDailyIds].forEach((nid) => {
        const set = territoryUGSMap[nid];
        if (set) set.forEach((name) => foundUGSSet.add(name));
    });

    const names = allUgsNames();
    const codesByName = new Map();
    for (const { ugs_name, ugs_code } of [...ugsData, ...ugsCatalog]) {
        if (ugs_name && ugs_code) codesByName.set(ugs_name, String(ugs_code));
    }
    names.sort((a, b) => (codesByName.get(a) ?? '').localeCompare(codesByName.get(b) ?? ''));
    let ugsRows = '';
    names.forEach((ugsName) => {
        ugsRows += `<tr><td>${codesByName.get(ugsName) ?? '—'}</td><td>${ugsName}</td><td>${foundUGSSet.has(ugsName) ? 'да' : '—'}</td></tr>`;
    });

    const ugsCount = foundUGSSet.size;
    const idx = props.transport_weighted_ugs;
    const withoutMoscow = props.transport_weighted_ugs_without_moscow;
    const noRoad = props.access_status === 'no_road_data';
    const noSpo = props.access_status === 'no_spo_50km';
    const city = props.access_city;
    const hasWeekendColleges = noSpo && collegesData.some((c) => weekendSet.has(tid(c.territory_id)));
    const group = availabilityGroup(idx, props.access_status);
    const indexLabel = !noRoad && Number.isFinite(idx) ? muniScore.format(idx) : '—';
    const withoutMoscowLabel = !noRoad && Number.isFinite(withoutMoscow) ? muniScore.format(withoutMoscow) : '—';
    document.getElementById('fullscreen-card-name').textContent = city || municipalityLabel(props);
    document.getElementById('fullscreen-card-index').textContent = `Индекс обеспеченности: ${indexLabel} · ${group.label}`;
    document.getElementById('fullscreen-card-colleges').textContent = noRoad
        ? `Местные колледжи: ${props.access_area_colleges ?? props.spo_count ?? 0}`
        : `Колледжи до 50 км: ${props.colleges_within_50 ?? 'Нет данных'}`;
    fullscreenCard.hidden = false;
    const population = city ? props.access_city_population_15_25 : props.population_15_25;
    const populationDate = city ? props.access_city_population_date : props.population_date;
    let populationLabel = 'Нет данных';
    if (Number(population) > 0) {
        const date = populationDate?.split('-').reverse().join('.');
        const period = date ? `на ${date}` : 'за 2024 год';
        populationLabel = `${Number(population).toLocaleString('ru-RU')} · ${period}`;
    }
    info.innerHTML = `
        <div class="municipality-card">
            <h2 class="card-title">${city || props.municipal_district_name_short || '—'}</h2>
            ${city ? '<p class="municipality-type">(город федерального значения)</p>'
                : props.municipal_district_type ? `<p class="municipality-type">(${props.municipal_district_type})</p>` : ''}
            <div class="card-info">
                ${city ? `<div class="stat-row"><span>Колледжи и филиалы в городе</span><strong>${props.access_area_colleges}</strong></div>`
                    : `<div class="stat-row"><span>Регион</span><strong>${props.region_name || '—'}</strong></div>`}
                <div class="stat-row"><span>Индекс обеспеченности</span><strong>${indexLabel}</strong></div>
                <div class="stat-row"><span>Группа обеспеченности</span><strong>${group.label}</strong></div>
                ${MOSCOW_COMPARISON_REGIONS.has(props.region_name) ? `<div class="stat-row"><span>Индекс обеспеченности без СПО Москвы</span><strong>${withoutMoscowLabel}</strong></div>` : ''}
                ${noSpo ? '' : `<div class="stat-row"><span>${noRoad ? 'Местные УГС' : 'УГС в пределах 50 км'}</span><strong>${ugsCount} / ${names.length || 42}</strong></div>`}
                <div class="stat-row"><span>Население 15–25 лет</span><strong>${populationLabel}</strong></div>
                ${!city && !noRoad ? `<div class="stat-row"><span>Колледжи в самом муниципалитете</span><strong>${props.spo_count ?? 0}</strong></div>` : ''}
                ${noRoad && !city ? `<div class="stat-row"><span>Местные колледжи</span><strong>${props.spo_count ?? 0}</strong></div>` : ''}
                ${[50, 150, 400, 1000].map(limit => `<div class="stat-row"><span>Колледжи в пределах ${limit} км</span><strong>${noRoad ? 'Нет данных' : (props[`colleges_within_${limit}`] ?? 'Нет данных')}</strong></div>`).join('')}
            </div>
            ${noSpo ? `<p class="text-muted">${hasWeekendColleges
                ? 'В пределах 50 км СПО нет. Колледжи из пояса свыше 50 и до 150 км приведены ниже.'
                : 'В пределах 150 км по транспортному графу колледжи не найдены.'}</p>` : `
            <h3 class="card-section-title">${noRoad ? 'Местные УГС' : city ? 'УГС в городе и у соседей в пределах 50 км' : 'УГС в муниципалитете и у соседей в пределах 50 км'}</h3>
            ${noRoad ? '<p>В СберИндексе нет дорожных связей этой территории. Показаны местные программы.</p>' : ''}
            <div class="table-wrap">
                <table class="data-table">
                    <thead><tr><th scope="col">Код УГС</th><th scope="col">УГС</th><th scope="col">Есть</th></tr></thead>
                    <tbody>${ugsRows}</tbody>
                </table>
            </div>
            `}
        </div>
    `;

    const infoBounds = info.getBoundingClientRect();
    if (reveal && !fullscreenCard.getClientRects().length && (infoBounds.top >= window.innerHeight || infoBounds.top < 0)) {
        info.scrollIntoView({ block: 'start' });
    }

    renderNearbyColleges(props, localSet, dailySet, weekendSet,
        new Set(neighborsByBand(neighborsData, 'monthly')), appliedUgs);

}

regionFilter.addEventListener('change', () => {
    fillMunicipalityFilter();
    focusSelectedTerritory();
});
municipalityFilter.addEventListener('change', focusSelectedTerritory);
groupFilter.addEventListener('change', filterMunicipalities);
function updateUgsLabel() {
    const labels = Array.from(document.querySelectorAll('#ugs-checkboxes input:checked'),
        input => input.closest('label').textContent.trim());
    document.getElementById('ugs-current').textContent = labels[0] || 'Выбрать УГС';
    const more = document.getElementById('ugs-more');
    more.hidden = labels.length < 2;
    more.textContent = labels.length > 1 ? 'ещё ' + (labels.length - 1) : '';
    dropdownBtn.title = labels.join('\n');
}

function applyUgsSelection() {
    appliedUgs = Array.from(document.querySelectorAll('#ugs-checkboxes input:checked'), (c) => c.value);
    updateUgsLabel();
    filterMunicipalities();
    updateCollegeLayer();
    const selected = geoData.features.find(f => tid(f.properties.territory_id) === selectedMunicipalityId);
    if (selected) showMunicipality(selected.properties, false);
}
document.getElementById('apply-filter')?.addEventListener('click', applyUgsSelection);
document.getElementById('ugs-confirm').addEventListener('click', () => {
    applyUgsSelection();
    setDropdownOpen(false);
    dropdownBtn.focus();
});
document.getElementById('clear-filter')?.addEventListener('click', () => {
    document.querySelectorAll('#ugs-checkboxes input').forEach((c) => {
        c.checked = false;
    });
    appliedUgs = [];
    updateUgsLabel();
    updateCollegeLayer();
    groupFilter.value = '';
    const hadLocation = Boolean(regionFilter.value || municipalityFilter.value || selectedMunicipalityId);
    if (hadLocation) {
        regionFilter.value = '';
        fillMunicipalityFilter();
        focusSelectedTerritory();
    } else {
        filterMunicipalities();
    }
});

const dropdown = document.getElementById('ugs-dropdown');
const dropdownBtn = document.getElementById('ugs-dropdown-btn');
const dropdownPanel = document.getElementById('ugs-dropdown-panel');

function setDropdownOpen(open) {
    if (!dropdownPanel || !dropdownBtn) return;
    dropdownPanel.hidden = !open;
    if (open) document.getElementById('ugs-search').focus();
    dropdownBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
}

dropdownBtn?.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    setDropdownOpen(dropdownPanel.hidden);
});

document.addEventListener('click', (e) => {
    if (dropdown && !dropdown.contains(e.target)) setDropdownOpen(false);
});

document.getElementById('ugs-select-all')?.addEventListener('click', (e) => {
    e.stopPropagation();
    document.querySelectorAll('#ugs-checkboxes input').forEach((c) => {
        c.checked = true;
    });
});
document.getElementById('ugs-clear-all')?.addEventListener('click', (e) => {
    e.stopPropagation();
    document.querySelectorAll('#ugs-checkboxes input').forEach((c) => {
        c.checked = false;
    });
});

