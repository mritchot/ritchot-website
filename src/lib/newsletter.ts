/** Where the signup form posts. The path ends in the newsletter's Buttondown
 * username. `public/_headers` allows form posts to this origin only;
 * test/newsletter.test.mjs keeps the two in step. */
export const NEWSLETTER_ENDPOINT =
  'https://buttondown.com/api/emails/embed-subscribe/ritchot';
