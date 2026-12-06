(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PlannerStudy = factory();
}(this, function () {
  'use strict';

  function isCatalogKind(kind) { return kind === 'category' || kind === 'subject'; }

  function project(state, records) {
    var categories = new Map(), subjects = new Map(), units = new Map();
    var archivedCategories = new Map(), archivedSubjects = new Map();
    var base = Array.isArray(state.categories) && state.categories.length ?
      state.categories : [{ id: 'c1', name: '공부', scope: 'study' }];
    base.forEach(function (entry) { if (entry && entry.id) categories.set(entry.id, entry); });
    (Array.isArray(state.subjects) ? state.subjects : []).forEach(function (entry) {
      if (entry && entry.id) subjects.set(entry.id, entry);
    });
    (Array.isArray(state.customUnits) ? state.customUnits : []).forEach(function (entry) {
      if (entry && entry.id && typeof entry.name === 'string') units.set(entry.id, entry);
    });
    Object.keys(records).forEach(function (key) {
      var record = records[key];
      if (record.kind === 'unit') {
        units.set(record.entry.id, record.entry);
        return;
      }
      if (!isCatalogKind(record.kind)) return;
      var category = record.kind === 'category';
      var active = category ? categories : subjects;
      var archived = category ? archivedCategories : archivedSubjects;
      var entry = Object.assign({}, record.entry, {
        managed: true, editable: record.memberCanEdit === true, version: record.version
      });
      if (record.removed) {
        archived.set(entry.id, entry);
        active.delete(entry.id);
      } else active.set(entry.id, entry);
    });
    var usedCategories = new Set();
    subjects.forEach(function (subject, id) {
      if (archivedCategories.has(subject.categoryId)) {
        archivedSubjects.set(id, subject);
        subjects.delete(id);
      } else usedCategories.add(subject.categoryId);
    });
    return {
      categories: Array.from(categories.values()).filter(function (category) {
        return category.id === 'c1' || category.scope === 'study' || usedCategories.has(category.id);
      }),
      subjects: Array.from(subjects.values()),
      units: Array.from(units.values()),
      archivedCategories: archivedCategories,
      archivedSubjects: archivedSubjects
    };
  }

  return { project: project, isCatalogKind: isCatalogKind };
}));
