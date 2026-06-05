import multer from 'multer';

const MAX_FILE_SIZE = 5 * 1024 * 1024;
const MAX_LOGO_SIZE = 4 * 1024 * 1024;
const MAX_FAVICON_SIZE = 1 * 1024 * 1024;

const VALID_LOGOTYPES = ['image/jpeg', 'image/png', 'image/svg+xml', 'image/jpg'];
const VALID_FAVICONTYPES = ['image/x-icon', 'image/png'];

const fileFilter = (req, file, cb) => {
  if (file.fieldname === 'file') {
    return cb(null, true);
  }

  if (file.fieldname === 'logo') {
    if (VALID_LOGOTYPES.includes(file.mimetype)) {
      return cb(null, true);
    }
    return cb(new Error('Logo must be in jpeg, png, svg, or jpg format'), false);
  }
  
  if (file.fieldname === 'logoDark') {
    if (VALID_LOGOTYPES.includes(file.mimetype)) {
      return cb(null, true);
    }
    return cb(new Error('LogoDark must be in jpeg, png, svg, or jpg format'), false);
  }

  if (file.fieldname === 'favicon') {
    if (VALID_FAVICONTYPES.includes(file.mimetype)) {
      return cb(null, true);
    }
    return cb(new Error('Favicon must be in .ico or .png format'), false);
  }

  return cb(new Error('Unexpected field'), false);
};

const multerConfig = multer({
  storage: multer.memoryStorage(),
  fileFilter: fileFilter,
  limits: {
    fileSize: (req, file, cb) => {
      if (file.fieldname === 'file') {
        cb(null, MAX_FILE_SIZE);
      } else if (file.fieldname === 'logo') {
        cb(null, MAX_LOGO_SIZE);
      } else if (file.fieldname === 'logodark') {
        cb(null, MAX_LOGO_SIZE);
      } else if (file.fieldname === 'favicon') {
        cb(null, MAX_FAVICON_SIZE);
      } else {
        cb(new Error('Unexpected field'));
      }
    },
  },
});

export default function getConfig() {
  return multerConfig.fields([
    { name: 'file', maxCount: 1 },
    { name: 'logo', maxCount: 1 },
    { name: 'logoDark', maxCount: 1 },
    { name: 'favicon', maxCount: 1 }
  ]);
}