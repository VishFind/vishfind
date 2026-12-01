'use strict';

const schema = require('./schema');
const extract = require('./extract');
const criteria = require('./criteria');
const pick = require('./pick');

module.exports = {
  ...schema,
  extractProductAttrs: extract.extractProductAttrs,
  isKnown: extract.isKnown,
  categoryIdFromHint: schema.categoryIdFromHint,
  isFootwearProduct: schema.isFootwearProduct,
  isBagProduct: schema.isBagProduct,
  CRITERIA: criteria.CRITERIA,
  criteriaForCategory: criteria.criteriaForCategory,
  hasCompleteness: criteria.hasCompleteness,
  pickObjectiveLeaders: pick.pickObjectiveLeaders,
  jacketTypeMix: pick.jacketTypeMix,
  HOW_WE_CHOOSE: {
    title: 'Как мы выбираем',
    principle:
      'Отбор по данным магазинов: нормализованные признаки в каталоге (params/description при импорте, название — запасной источник). Нет признака — критерий не оценивается. Один товар может получить несколько номинаций. Комиссия и бренд не влияют на ранг.',
    steps: [
      'Определяем категорию вещи по запросу (для «обувь»/«сумка»/«аксессуар» — весь пул категории, не поиск слова в названии).',
      'Берём заранее посчитанные признаки: значение, источник, уверенность.',
      'По каждому критерию допускаем только товары с достаточным числом известных признаков.',
      'Лидер номинации; один товар — несколько бейджей; не более двух карточек с одного магазина; без паддинга.',
      'Показываем причину; для признаков из названия — пометка «по названию».',
    ],
  },
};
