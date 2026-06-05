import * as workSpaceService from '../workSpace.service.js';
import HttpErrors from 'http-errors';

export default async function isUserWorkSpace(req, res, next) {
  const workSpace = await workSpaceService.getWorkSpace({
    _id: req.params.id,
    createdBy: req.user._id,
  });
  if (!workSpace) throw new HttpErrors.NotFound('workSpace not found');
  next();
}
