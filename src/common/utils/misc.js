import util from 'util';
import CryptoJS from 'crypto-js';

const _24HrsInMS = 24 * 60 * 60 * 1000;
const getHrsInMS = (x) => x * 60 * 60 * 1000;
const getMinsInMS = (x) => x * 60 * 1000;
const minsToHrs = (x) => x / 60;
const hrsToMins = (x) => x * 60;
const random = (n) => Math.floor(Math.random() * n);

const expand = (obj) => util.inspect(obj, { showHidden: false, depth: null });

const getObjValueFromPath = (obj, path, delimitter = '.') => {
  if (!path || !obj) return undefined;
  return path.split(delimitter).reduce((acc, key) => acc?.[key], obj);
};

const extractDomain = (url) => {
  const match = url.match(/^(?:https?:\/\/)?(?:www\.)?([^\/:?#]+)(?:[\/:?#]|$)/i);
  return match ? match[1] : null;
};

const removeEmptyEntries = (obj) => {
  if (Array.isArray(obj)) {
    for (let i = obj.length - 1; i >= 0; i--) {
      if (obj[i] === undefined || obj[i] === null) obj.splice(i, 1);
      else removeEmptyEntries(obj[i]);
    }
  } else if (typeof obj === 'object' && obj !== null) {
    for (const key of Object.keys(obj)) {
      removeEmptyEntries(obj[key]);
      if (
        obj[key] === undefined ||
        obj[key] === null ||
        obj[key] === '' ||
        (Array.isArray(obj[key]) && obj[key].length === 0) ||
        (typeof obj[key] === 'object' && Object.keys(obj[key]).length === 0)
      ) {
        delete obj[key];
      }
    }
  }
};

const addErrorProps = (err, props) => Object.assign(err, props);
const throwError = (msg, props = {}) => { throw addErrorProps(new Error(msg), { status: 400, ...props }); };

const convertToBuffer = (hash, searchAfterStr) => Buffer.from(`${hash}:${searchAfterStr}`).toString('base64');

const covertToHash = (filters, sort = []) => {
  return CryptoJS.SHA256(JSON.stringify({ ...filters, sort })).toString(CryptoJS.enc.Hex);
};

const bufferFromAscii = (nextPage) => {
  const [_hash, _nextPage] = Buffer.from(nextPage, 'base64').toString('ascii').split(':');
  return { _hash, _nextPage };
};

export {
  _24HrsInMS,
  getHrsInMS,
  getMinsInMS,
  minsToHrs,
  hrsToMins,
  random,
  expand,
  extractDomain,
  removeEmptyEntries,
  addErrorProps,
  throwError,
  convertToBuffer,
  covertToHash,
  bufferFromAscii,
  getObjValueFromPath,
};
