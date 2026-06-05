import * as menuService from "./service.js";

export async function getAllMenus(req, res, next) {
  try {
    const partnerId = req?.user?.isPartner ? req?.user?._id : req?.user?.partnerAccountId
    const menus = await menuService.getAllMenus(partnerId);
    return res.status(200).json({ success: true, data: menus });

  } catch (err) {
    next(err);
  }
}

export async function getMenuById(req, res, next) {
  try {
    const partnerId = req?.user?.isPartner ? req?.user?._id : req?.user?.partnerAccountId
    const menu = await menuService.getMenuById(req.params.id, partnerId);
    if (!menu) return res.status(404).json({ error: "Menu not found" });

    return res.status(200).json({ success: true, data: menu });

  } catch (err) {
    next(err);
  }
}

export async function createMenu(req, res, next) {
  try {
    const partnerId = req?.user?.isPartner ? req?.user?._id : req?.user?.partnerAccountId
    const menu = await menuService.createMenu(req.body, req?.user?._id, partnerId);
    return res.status(201).json({ success: true, data: menu });

  } catch (err) {
    next(err);
  }
}

export async function updateMenu(req, res, next) {
  try {
    const partnerId = req?.user?.isPartner ? req?.user?._id : req?.user?.partnerAccountId
    const updated = await menuService.updateMenu(req.params.id, { ...req.body }, req?.user?._id, partnerId);

    if (!updated) {
      return res.status(404).json({ error: "Menu not found" });
    }

    return res.status(200).json({
      success: true,
      data: updated
    });

  } catch (err) {
    next(err);
  }
}

export async function deleteMenu(req, res, next) {
  try {
    const partnerId = req?.user?.isPartner ? req?.user?._id : req?.user?.partnerAccountId
    const deleted = await menuService.deleteMenu(req.params.id, partnerId);
    if (!deleted) return res.status(404).json({ error: "Menu not found" });

    return res.status(200).json({ success: true, message: "Menu deleted successfully" });

  } catch (err) {
    next(err);
  }
}

export async function resetPartnerMenus(req, res, next) {
  try {
    const partnerId = req?.user?.isPartner ? req?.user?._id : req?.user?.partnerAccountId
    await menuService.resetPartnerMenus(partnerId);

    return res.status(200).json({ success: true, message: "Custom Menu Reset successfully" });

  } catch (err) {
    next(err);
  }
}
