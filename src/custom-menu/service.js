import HttpErrors from "http-errors";
import mongoose from "mongoose";
import CustomMenu from "./model.js";
import { hasExistingMenus, seedDefaultMenus } from "./migration.js";

// ============================================================
// HELPER: Detect transaction support ONCE at startup (not per-request)
// ============================================================
let _transactionSupported = null;

async function isTransactionSupported() {
  if (_transactionSupported !== null) return _transactionSupported;
  
  try {
    const admin = CustomMenu.db.admin();
    const info = await admin.command({ ismaster: 1 });
    _transactionSupported = !!(info && info.setName);
  } catch {
    _transactionSupported = false;
  }
  return _transactionSupported;
}

// ============================================================
// HELPER: Format date as DD-MM-YYYY
// ============================================================
const formatDate = (date) => {
  if (!date) return null;
  const d = new Date(date);
  const day = String(d.getDate()).padStart(2, '0');
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const year = d.getFullYear();
  return `${day}-${month}-${year}`;
};

// ============================================================
// HELPER: Get full name from user object
// ============================================================
const getFullName = (user) => {
  if (!user) return null;
  return `${user.name?.first || ''} ${user.name?.last || ''}`.trim() || null;
};
export async function getAllMenus(partnerId) {
  const partnerObjectId = mongoose.Types.ObjectId.isValid(partnerId)
    ? new mongoose.Types.ObjectId(partnerId)
    : partnerId;

  const items = await CustomMenu.aggregate([
    { $match: { partnerId: partnerObjectId } },

    {
      $project: {
        type: 1,
        label: 1,
        icon: 1,
        order: 1,
        isActive: 1,
        path: 1,
        openIn: 1,
        parentSection: 1,
        isDefaultMenu: 1,
        isDefaultSection: 1,
        subMenus: 1,
        createdAt: 1,
        createdBy: 1
      }
    },

    { $sort: { order: 1 } },

    {
      $lookup: {
        from: 'users',
        let: { createdById: '$createdBy' },
        pipeline: [
          { $match: { $expr: { $eq: ['$_id', '$$createdById'] } } },
          { $project: { 'name.first': 1, 'name.last': 1, _id: 0 } }  
        ],
        as: 'createdByUser'
      }
    },

    {
      $unwind: {
        path: '$createdByUser',
        preserveNullAndEmptyArrays: true
      }
    },

    { $limit: 1000 },

    {
      $facet: {
        sections: [
          { $match: { type: "section" } }
        ],
        menus: [
          { $match: { type: "menu" } }
        ]
      }
    }
  ]);

  const { sections = [], menus = [] } = items[0] || {};

  if (!menus.length) {
    throw HttpErrors.NotFound("Menus not available");
  }

  // Format for Section → Menus → Submenus
  const formatted = sections.map(section => {
    const sectionMenus = menus
      .filter(menu => String(menu.parentSection) === String(section._id))
      .map(menu => ({
        id: menu._id,
        label: menu.label,
        icon: menu.icon,
        order: menu.order,
        isActive: menu.isActive,
        openIn: menu.openIn,
        createdAt: formatDate(menu.createdAt),
        createdBy: getFullName(menu.createdByUser),
        path: menu.path,
        isDefaultMenu: menu.isDefaultMenu,
        parentSection: menu.parentSection,
        subItems: Array.isArray(menu.subMenus)
          ? menu.subMenus.map(sm => ({
              id: sm._id,
              label: sm.label,
              path: sm.path,
              icon: sm.icon,
              order: sm.order,
              isActive: sm.isActive,
              openIn: sm.openIn,
              parentId: menu._id,
              isDefaultMenu: sm.isDefaultMenu,
              parentLabel: menu.label
            }))
          : []
      }));

    return {
      id: section._id,
      section: section.label,
      icon: section.icon,
      order: section.order,
      isActive: section.isActive,
      isDefaultSection: section.isDefaultSection,
      createdAt: formatDate(section.createdAt),
      createdBy: getFullName(section.createdByUser),
      menus: sectionMenus
    };
  });

  return formatted;
}

export async function getMenuById(id, partnerId) {
  const menu = await CustomMenu.findOne({
    _id: id,
    partnerId: partnerId
  })
    .select('type label icon order path openIn parentSection subMenus isActive isDefaultMenu isDefaultSection createdAt')
    .lean()
    .exec();

  if (!menu) {
    throw HttpErrors.NotFound("Menu not found");
  }
  return menu;
}

export async function createMenu(menuDetails, userId, partnerId) {
  // Check if partner has any menus
  const hasMenus = await hasExistingMenus(partnerId);

  if (!hasMenus) {
    try {
      await seedDefaultMenus(partnerId, userId);
    } catch (seedError) {
      throw seedError;
    }
  }

  await MenuCreationValidation(menuDetails, null, partnerId);

  const parentSection = menuDetails.parentSection || null;
  const hasOrder = typeof menuDetails.order === "number";

  // ✅ Use cached transaction support check
  const useTransactions = await isTransactionSupported();
  let session = null;

  if (useTransactions) {
    session = await CustomMenu.startSession();
    session.startTransaction();
  }

  try {
    let orderToUse;

    const maxDoc = await CustomMenu.findOne({ 
      parentSection: parentSection, 
      partnerId: partnerId 
    })
      .sort({ order: -1 })
      .select('order')
      .lean()
      .session(session);

    const maxOrder = maxDoc ? maxDoc.order : -1;

    if (!hasOrder) {
      orderToUse = maxOrder + 1;
    } else {
      orderToUse = Math.min(menuDetails.order, maxOrder + 1);

      // Shift existing menus
      await CustomMenu.updateMany(
        { 
          parentSection: parentSection, 
          partnerId: partnerId,
          order: { $gte: orderToUse } 
        },
        { $inc: { order: 1 } },
        { session }
      );
    }

    const [created] = await CustomMenu.create([
      {
        ...menuDetails,
        order: orderToUse,
        createdBy: userId,
        parentSection: parentSection,
        partnerId: partnerId
      }
    ], { session });

    if (session) {
      await session.commitTransaction();
      session.endSession();
    }

    return created;
  } catch (err) {
    if (session) {
      try { await session.abortTransaction(); } catch {}
      try { session.endSession(); } catch {}
    }
    throw err;
  }
}

export async function updateMenu(id, menuDetails, userId, partnerId) {
  const existing = await CustomMenu.findOne({ _id: id, partnerId: partnerId })
    .select('_id type order parentSection isActive')
    .lean();

  if (!existing) {
    throw HttpErrors.NotFound("Menu not found");
  }

  const isSectionChanging =
    menuDetails.parentSection !== undefined &&
    String(menuDetails.parentSection) !== String(existing.parentSection);

  const isOrderChanging =
    !isSectionChanging &&
    typeof menuDetails.order === "number" &&
    menuDetails.order !== existing.order;

  // ✅ Use cached transaction support check
  const useTransactions = await isTransactionSupported();
  let session = null;

  if (useTransactions) {
    session = await CustomMenu.startSession();
    session.startTransaction();
  }

  try {
    let orderToUse = existing.order;
    const oldParentSection = existing.parentSection;
    const newParentSection = menuDetails.parentSection !== undefined
      ? menuDetails.parentSection
      : existing.parentSection;

    // CASE 1: Moving menu to a different section
    if (isSectionChanging) {
      const oldOrder = existing.order;

      // Fill the gap in the OLD section
      await CustomMenu.updateMany(
        {
          partnerId: partnerId,
          parentSection: oldParentSection,
          order: { $gt: oldOrder }
        },
        { $inc: { order: -1 } },
        { session }
      );


      const maxDoc = await CustomMenu.findOne({
        parentSection: newParentSection,
        partnerId: partnerId
      })
        .sort({ order: -1 })
        .select('order')
        .lean()
        .session(session);

      const maxOrderInNewSection = maxDoc ? maxDoc.order : -1;
      const hasRequestedOrder = typeof menuDetails.order === "number";

      if (!hasRequestedOrder) {
        orderToUse = maxOrderInNewSection + 1;
      } else {
        orderToUse = Math.max(0, Math.min(menuDetails.order, maxOrderInNewSection + 1));

        await CustomMenu.updateMany(
          {
            partnerId: partnerId,
            parentSection: newParentSection,
            order: { $gte: orderToUse }
          },
          { $inc: { order: 1 } },
          { session }
        );
      }
    }
    // CASE 2: Order change within the SAME section
    else if (isOrderChanging) {
      const parentSection = existing.parentSection;
      const oldOrder = existing.order;
      const newOrder = menuDetails.order;

      const maxDoc = await CustomMenu.findOne({
        parentSection: parentSection,
        partnerId: partnerId,
        _id: { $ne: id }
      })
        .sort({ order: -1 })
        .select('order')
        .lean()
        .session(session);

      const maxOrder = maxDoc ? maxDoc.order : -1;
      orderToUse = Math.max(0, Math.min(newOrder, maxOrder + 1));

      if (oldOrder !== orderToUse) {
        const baseQuery = {
          partnerId: partnerId,
          parentSection: parentSection,
          _id: { $ne: id }
        };

        if (oldOrder < orderToUse) {
          await CustomMenu.updateMany(
            { ...baseQuery, order: { $gt: oldOrder, $lte: orderToUse } },
            { $inc: { order: -1 } },
            { session }
          );
        } else {
          await CustomMenu.updateMany(
            { ...baseQuery, order: { $gte: orderToUse, $lt: oldOrder } },
            { $inc: { order: 1 } },
            { session }
          );
        }
      }
    }

    // Update the menu
    const updateData = {
      ...menuDetails,
      order: orderToUse,
      parentSection: newParentSection,
      updatedBy: userId
    };

    const updated = await CustomMenu.findOneAndUpdate(
      { _id: id, partnerId: partnerId },
      updateData,
      { new: true, session }
    ).lean();

    // ✅ OPTIMIZED: Handle section disable/enable with bulkWrite instead of N+1
    if (updated.type === "section" && menuDetails.isActive !== undefined && menuDetails.isActive !== existing.isActive) {
      const relatedMenus = await CustomMenu.find({
        type: "menu",
        parentSection: updated._id,
        partnerId: partnerId
      })
        .select('_id subMenus')
        .lean()
        .session(session);

      if (relatedMenus.length > 0) {
        const newActiveState = menuDetails.isActive;

        // ✅ Use bulkWrite instead of multiple findOneAndUpdate calls
        const bulkOps = relatedMenus.map(menu => ({
          updateOne: {
            filter: { _id: menu._id, partnerId: partnerId },
            update: {
              $set: {
                isActive: newActiveState,
                subMenus: menu.subMenus.map(submenu => ({
                  ...submenu,
                  isActive: newActiveState
                })),
                updatedBy: userId
              }
            }
          }
        }));

        await CustomMenu.bulkWrite(bulkOps, { session });
      }
    }

    if (session) {
      await session.commitTransaction();
      session.endSession();
    }

    return updated;
  } catch (err) {
    if (session) {
      try { await session.abortTransaction(); } catch {}
      try { session.endSession(); } catch {}
    }
    throw err;
  }
}

export async function deleteMenu(id, partnerId) {
  const existing = await CustomMenu.findOne({ _id: id, partnerId })
    .select('_id type order parentSection isDefaultMenu isDefaultSection')
    .lean();
  
  if (!existing) {
    throw HttpErrors.NotFound("Menu not found");
  }

  if (existing.isDefaultMenu || existing.isDefaultSection) {
    throw HttpErrors.BadRequest("Default Menu Or Section can not delete!");
  }

  // ✅ Use cached transaction support check
  const useTransactions = await isTransactionSupported();
  let session = null;

  if (useTransactions) {
    session = await CustomMenu.startSession();
    session.startTransaction();
  }

  try {
    const parentSection = existing.parentSection;
    const deletedOrder = existing.order;

    // Handle section deletion - move default menus back
    if (existing.type === 'section') {
      const relatedMenus = await CustomMenu.find({
        parentSection: id,
        partnerId,
        isDefaultMenu: true
      })
        .select('_id defaultParentSectionId')
        .lean()
        .session(session);
      
      if (relatedMenus.length > 0) {
        const bulkOps = relatedMenus.map(menu => ({
          updateOne: {
            filter: { _id: menu._id },
            update: { $set: { parentSection: menu.defaultParentSectionId } }
          }
        }));

        await CustomMenu.bulkWrite(bulkOps, { session });
      }
    }

    // Delete the menu/section
    await CustomMenu.findByIdAndDelete(id, { session });

    // Shift remaining items
    const shiftQuery = {
      partnerId: partnerId,
      order: { $gt: deletedOrder }
    };

    if (parentSection === null) {
      shiftQuery.parentSection = null;
      shiftQuery.type = 'section';
    } else {
      shiftQuery.parentSection = parentSection;
    }

    await CustomMenu.updateMany(
      shiftQuery,
      { $inc: { order: -1 } },
      { session }
    );

    if (session) {
      await session.commitTransaction();
      session.endSession();
    }

    return { success: true, deletedId: id };
  } catch (err) {
    if (session) {
      try { await session.abortTransaction(); } catch {}
      try { session.endSession(); } catch {}
    }
    throw err;
  }
}

async function MenuCreationValidation(data, excludeId = null, partnerId) {
  const { parentSection, label, type, subMenus } = data;

  const duplicateLabel = await CustomMenu.findOne({
    label,
    parentSection: parentSection || null,
    partnerId: partnerId,
    _id: { $ne: excludeId }
  })
    .select('_id')
    .lean();

  if (duplicateLabel) {
    throw HttpErrors.BadRequest(`Menu label "${label}" already exists in this section`);
  }

  // Submenu duplicate check (in-memory, no DB call needed)
  if (type === "menu" && Array.isArray(subMenus) && subMenus.length > 0) {
    const labels = subMenus.map(s => s.label);
    const paths = subMenus.map(s => s.path);

    if (new Set(labels).size !== labels.length) {
      throw HttpErrors.BadRequest("Duplicate submenu label found");
    }

    if (new Set(paths).size !== paths.length) {
      throw HttpErrors.BadRequest("Duplicate submenu path found");
    }
  }
}

// ============================================================
// RESET PARTNER MENUS
// ============================================================
export async function resetPartnerMenus(partnerId) {
  try {
    const deleteResult = await CustomMenu.deleteMany({ partnerId });

    return {
      success: true,
      message: "Menus reset successfully",
      deletedCount: deleteResult.deletedCount
    };

  } catch (error) {
    throw error;
  }
}