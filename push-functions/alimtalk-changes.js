'use strict';

const changes = 'plannerAlimtalkChanges';

function scheduleAlertStart(account) {
  const preference = account?.scheduleAlerts;
  if (preference?.enabled === false) return Infinity;
  const changedAt = preference?.changedAt;
  return typeof changedAt?.toMillis === 'function' ? changedAt.toMillis() : 0;
}

function markAlimtalkChange(tx, db, uid) {
  tx.set(db.collection(changes).doc(uid), { updatedAt: new Date() });
}

module.exports = { changes, markAlimtalkChange, scheduleAlertStart };
