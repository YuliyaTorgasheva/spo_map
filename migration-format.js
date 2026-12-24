export const rate = value => value.toLocaleString('ru-RU',{minimumFractionDigits:1,maximumFractionDigits:1})+' %';

export function rankNote() {
    return 'Приток — доля выпускников других регионов среди поступивших в СПО региона. Отток — доля уехавших среди выпускников школ региона, поступивших в СПО России. Первое место соответствует максимальному притоку или минимальному оттоку.';
}
