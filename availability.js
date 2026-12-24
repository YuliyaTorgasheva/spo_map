// Higher accessibility is shown in darker shades.
export const AVAILABILITY_GRADES = [
    { id: 'poor', color: '#fff1d6', label: 'Плохо', min: 0, range: '0–9' },
    { id: 'below_mid', color: '#ffc56d', label: 'Ниже среднего', min: 10, range: '10–14' },
    { id: 'mid', color: '#f58839', label: 'Средне', min: 15, range: '15–19' },
    { id: 'good', color: '#b94215', lightText: true, label: 'Хорошо', min: 20, range: '20–29' },
    { id: 'excel', color: '#641b0e', lightText: true, label: 'Отлично', min: 30, range: '30 и более' },
];
const NO_ROADS = { id: 'no_road_data', label: 'Нет дорожных данных' };
export const AVAILABILITY_GROUPS = [...AVAILABILITY_GRADES, NO_ROADS];

export function availabilityGroup(index, status) {
    if (status === 'no_road_data' || !Number.isFinite(index)) return NO_ROADS;
    return AVAILABILITY_GRADES.findLast(({ min }) => index >= min);
}
