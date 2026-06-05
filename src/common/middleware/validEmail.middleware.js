import HttpErrors from 'http-errors';
import _ from 'lodash';

export default async function checkEmailValid(req, res, next) {
  const email = req?.body?.email;
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (_.isNull(email) || _.isEmpty(email) || !emailRegex.test(email)) {
    throw new HttpErrors.NotFound('Please add a valid email.');
  } else {
    return next();
  }
}
