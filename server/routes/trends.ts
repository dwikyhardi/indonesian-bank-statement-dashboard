// Spending per category, month by month.
import { accountList, type Routes } from '../input.ts';
import { trends } from '../logic/trends.ts';

export const trendRoutes: Routes = {
  'GET trends': ({ db, q }) => trends(db, accountList(q)),
};
