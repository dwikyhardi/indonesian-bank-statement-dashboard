import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addEdge, columnsOf, complete, moveEdge, removeEdge, rolesOf, setRole, type Role } from '../web/src/roles.ts';

const roles: Role[] = ['date', 'description', 'description', 'amount', 'balance'];
const edges = [0, 80, 200, 300, 400, 500];

test('column roles survive the round trip', () => {
  assert.deepEqual(rolesOf(columnsOf(roles), 5), roles);
  assert.ok(complete(columnsOf(roles)));
  assert.equal(complete(columnsOf(['skip', 'description', 'amount'])), false);
});

test('a debit or credit column replaces the single amount column', () => {
  const r = setRole(setRole(roles, 3, 'debit'), 4, 'credit');
  assert.deepEqual(r, ['date', 'description', 'description', 'debit', 'credit']);
  assert.deepEqual(setRole(r, 4, 'amount'), ['date', 'description', 'description', 'skip', 'amount']);
  assert.deepEqual(setRole(roles, 1, 'date')[0], 'skip');
});

test('moving, adding and removing borders keeps the roles in place', () => {
  const more = addEdge({ edges, roles }, 350);
  assert.deepEqual([more.edges, more.roles], [[0, 80, 200, 300, 350, 400, 500], ['date', 'description', 'description', 'amount', 'skip', 'balance']]);
  assert.deepEqual(removeEdge(more, 4), { edges, roles });
  assert.deepEqual(addEdge({ edges, roles }, 81).edges, edges);
  assert.deepEqual(removeEdge({ edges, roles }, 0).edges, edges);
  assert.deepEqual(moveEdge(edges, 1, 999)[1], 196);
});
