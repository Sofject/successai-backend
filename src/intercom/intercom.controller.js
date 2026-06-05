import { updateOnboardingAttributes } from "../common/utils/intercom.js";
import * as intercomService from "./intercom.service.js";
import HttpErrors from "http-errors";

export const createIntercomUser = async (data) => {
  const user = await intercomService.createUser(data);
  if (!user) throw new HttpErrors.NotFound("Campaign not found");
  return;
};
export const addIntercomEvent = async (event, user) => {
  const createdEvent = await intercomService.createIntercomEvent(event, user);
  return createdEvent;
};

export const findUserFromIntercom = async (email) => {
  const user = await intercomService.findUserFromIntercom(email);
  if (!user) throw new HttpErrors.NotFound("User not found on Intercom");
  return user;
};
export const UpdateIntercomEvent = async (req, res) => {
  const IntercomData = await intercomService.UpdateIntercomEvent(
    req.body.user,
    req.body.attribute,
    req.body.value
  );
  if (!IntercomData) throw new HttpErrors.NotFound("Not FOund");
  res.send({ IntercomData });
};
export const GetIntercomUserCustomAttributes = async (req, res) => {
  const IntercomCustomAttributes = await intercomService.getOnboardingAttributes(
    req.user._id
  );
  if (!IntercomCustomAttributes) throw new HttpErrors.NotFound("Not Found");
  res.send({ IntercomCustomAttributes });
};
export const UpdateOnboardingAttribute = async (req, res) => {
  const isPartnerUser = req.user?.isPartner || req.user?.partnerAccountId
  const IntercomCustomAttributes = await updateOnboardingAttributes(
    req.user?.email,
    req.body.attribute,
    req.body.attributeValue,
    isPartnerUser
  );
  if (!IntercomCustomAttributes) throw new HttpErrors.NotFound("Not Found");
  res.send({ IntercomCustomAttributes });
};
