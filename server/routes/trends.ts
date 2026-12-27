// Spending per category, month by month, and what the latest month did differently.
import { accountList, type Routes } from '../input.ts';
import { monthReview } from '../logic/month.ts';
import { trends } from '../logic/trends.ts';

export const trendRoutes: Routes = {
  'GET trends': ({ db, q }) => trends(db, accountList(q)),
  'GET month': ({ db, q }) => ({ review: monthReview(db, accountList(q)) }),
};
