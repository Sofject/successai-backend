import client from "../../intercom/intercom-client.js";
import * as intercomService from "../../intercom/intercom.service.js";
import { intercomLogger } from "./logger.js";
import HttpErrors from 'http-errors';
import * as userService from "../../user/user.service.js";
export const generateIntercomEvent = async (email, eventName, metadata = {}, userId = null) => {
    const user = await userService.findById(userId);
    if (user.isPartner || user.partnerAccountId) { return false }
    const intercomUser = await intercomService.findUserFromIntercom(
        email
    );
    const intercomEvent = {
        eventName: eventName,
        id: intercomUser?.id,
        email,
        metadata,
        createdAt: Math.round(Date.now() / 1000),
        ...(userId && { userId })
    };
    // await intercomService.createIntercomEvent(intercomEvent);
    return { intercomUser, intercomEvent }
}

export const updateOnboardingAttributes = async (email, attribute, attributeValue, isPartnerUser) => {
    try {
        if (isPartnerUser) {
            return {}
        }
        const intercomUser = await intercomService.checkIntercomAvailability(email);
        if (!intercomUser?.data?.length) {
            throw "Intercom user not available."
        }
        const response = await client.contacts.update({
            id: intercomUser?.data?.[0]?.id,
            customAttributes: {
                [attribute]: attributeValue,
            },
        });
        return response
    } catch (err) {
        intercomLogger.error(err);
        throw err;
    }
}