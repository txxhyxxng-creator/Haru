'use strict';

const changes = 'plannerAlimtalkChanges';

function markAlimtalkChange(tx, db, uid) {
  tx.set(db.collection(changes).doc(uid), { updatedAt: new Date() });
}

module.exports = { changes, markAlimtalkChange };
