(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PlannerSchedule = factory();
}(this, function () {
  'use strict';

  function dayNumber(date) {
    return Date.parse(date + 'T00:00:00Z') / 86400000;
  }

  function isScheduled(item, date) {
    if (item.type !== 'routine') return item.type === 'todo' && item.date === date;
    if (!item.startDate || date < item.startDate) return false;
    if (item.repeat === 'interval') {
      return item.interval > 0 && (dayNumber(date) - dayNumber(item.startDate)) % item.interval === 0;
    }
    var weekday = new Date(date + 'T00:00:00Z').getUTCDay();
    return Array.isArray(item.days) && item.days.indexOf(weekday) !== -1;
  }

  return { dayNumber: dayNumber, isScheduled: isScheduled };
}));
