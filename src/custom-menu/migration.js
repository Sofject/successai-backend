// ============================================================================
// FILE: custom-menu/migration.js
// PURPOSE: Automatic default menu seeding for new users/partners
// ============================================================================

import CustomMenu from "./model.js";

/**
 * Default menu structure - matches hardcoded config.js(On FE SIDE FILE) structure
 */
const DEFAULT_MENU_STRUCTURE = [
  // ==================== LEADS SECTION ====================
  {
    type: "section",
    label: "LEADS",
    icon: null,
    order: 0,
    isActive: true,
    isDefaultSection: true,
    menus: [
      {
        type: "menu",
        label: "Lead Finder",
        icon: "SBSearch",
        path: "/leadFinder",
        order: 0,
        isActive: true,
        openIn: "_self",
        isDefaultMenu: true,
        subMenus: []
      },
      {
        type: "menu",
        label: "Lists",
        icon: "DynamicFormOutlined",
        path: "/lists",
        order: 1,
        isActive: true,
        openIn: "_self",
        isDefaultMenu: true,
        subMenus: []
      }
    ]
  },

  // ==================== OUTREACH SECTION ====================
  {
    type: "section",
    label: "OUTREACH",
    icon: null,
    order: 1,
    isActive: true,
    isDefaultSection: true,
    menus: [
      {
        type: "menu",
        label: "Accounts",
        icon: "SBEmail",
        path: "/accounts",
        order: 0,
        isActive: true,
        openIn: "_self",
        isDefaultMenu: true,
        subMenus: []
      },
      {
        type: "menu",
        label: "Campaigns",
        icon: "SBSend",
        path: "/campaigns",
        order: 1,
        isActive: true,
        openIn: "_self",
        isDefaultMenu: true,
        subMenus: []
      },
      {
        type: "menu",
        label: "Analytics",
        icon: "SBChart",
        path: "/analytics",
        order: 2,
        isActive: true,
        openIn: "_self",
        isDefaultMenu: true,
        subMenus: []
      },
      {
        type: "menu",
        label: "InboxHub",
        icon: "SBInbox",
        path: "/inboxhub",
        order: 3,
        isActive: true,
        openIn: "_self",
        isDefaultMenu: true,
        subMenus: []
      },
      {
        type: "menu",
        label: "Deal Pipeline",
        icon: "Timeline",
        path: "/dealPipeline",
        order: 4,
        isActive: true,
        openIn: "_self",
        isDefaultMenu: true,
        subMenus: []
      },
      {
        type: "menu",
        label: "Website Visitors",
        icon: "LanguageOutlined",
        path: "/website-visitor",
        order: 5,
        isActive: true,
        openIn: "_self",
        isDefaultMenu: true,
        subMenus: []
      },
      {
        type: "menu",
        label: "Email Validation",
        icon: "SBEmailVerification",
        path: "/email-validation",
        order: 6,
        isActive: true,
        openIn: "_self",
        isDefaultMenu: true,
        subMenus: []
      }
    ]
  },

  // ==================== PARTNER SECTION ====================
  {
    type: "section",
    label: "PARTNER",
    icon: null,
    order: 2,
    isActive: true,
    isDefaultSection: true,
    menus: [
      {
        type: "menu",
        label: "Partner/White Label",
        icon: "PeopleOutline",
        path: "#",
        order: 0,
        isActive: true,
        isDefaultMenu: true,
        openIn: "_self",
        subMenus: [
          {
            label: "Manage Users",
            path: "manage-users",
            icon: "ManageAccountsOutlined",
            order: 0,
            isActive: true,
            isDefaultMenu: true,
            openIn: "_self"
          },
          {
            label: "Brand Hub",
            path: "branding-configuration",
            icon: "BrandingWatermarkOutlined",
            order: 1,
            isActive: true,
            isDefaultMenu: true,
            openIn: "_self"
          },
          {
            label: "Plans",
            path: "plans",
            icon: "Payment",
            order: 2,
            isActive: true,
            isDefaultMenu: true,
            openIn: "_self"
          },
          {
            label: "Team Management",
            path: "team-management",
            icon: "Diversity3Outlined",
            order: 3,
            isActive: true,
            isDefaultMenu: true,
            openIn: "_self"
          },
          {
            label: "Custom Menu",
            path: "customMenu",
            icon: "DashboardCustomize",
            order: 4,
            isActive: true,
            isDefaultMenu: true,
            openIn: "_self"
          },
          {
            label: "Domain Orders",
            path: "partner-domain-orders",
            icon: "ShoppingCartOutlined",
            order: 5,
            isActive: true,
            isDefaultMenu: true,
            openIn: "_self"
          }
        ]
      }
    ]
  }
];

/**
 * Check if a partner already has menus
 * @param {String} partnerId - Partner/User ID
 * @returns {Boolean} - True if menus exist
 */
export async function hasExistingMenus(partnerId) {
  const count = await CustomMenu.countDocuments({ partnerId });
  return count > 0;
}

/**
 * Seed default menus for a new partner
 * @param {String} partnerId - Partner/User ID
 * @param {String} userId - User who triggered the creation (usually same as partnerId)
 * @returns {Object} - Summary of created menus
 */
export async function seedDefaultMenus(partnerId, userId) {
  try {
    // Check if menus already exist
    const existingCount = await CustomMenu.countDocuments({ partnerId });
    if (existingCount > 0) {
      return {
        success: false,
        message: "Menus already exist for this partner",
        existingCount
      };
    }

    const createdItems = [];
    const sectionIdMap = {}; // Maps section labels to their MongoDB _id

    // Phase 1: Create all sections
    for (const sectionData of DEFAULT_MENU_STRUCTURE) {
      const section = await CustomMenu.create({
        type: sectionData.type,
        label: sectionData.label,
        icon: sectionData.icon,
        order: sectionData.order,
        isActive: sectionData.isActive,
        isDefaultSection: sectionData.isDefaultSection,
        partnerId,
        createdBy: userId,
        parentSection: null // Sections have no parent
      });

      sectionIdMap[sectionData.label] = section._id;
      createdItems.push({
        type: "section",
        label: section.label,
        id: section._id
      });

    }

    // Phase 2: Create all menus under their respective sections
    for (const sectionData of DEFAULT_MENU_STRUCTURE) {
      const parentSectionId = sectionIdMap[sectionData.label];

      for (const menuData of sectionData.menus) {
        const menu = await CustomMenu.create({
          type: menuData.type,
          label: menuData.label,
          icon: menuData.icon,
          path: menuData.path,
          order: menuData.order,
          isActive: menuData.isActive,
          openIn: menuData.openIn,
          subMenus: menuData.subMenus, // Embedded subdocuments
          parentSection: parentSectionId, // Link to section
          defaultParentSectionId: parentSectionId, // default parentSection Id
          isDefaultMenu: menuData.isDefaultMenu,
          partnerId,
          createdBy: userId
        });

        createdItems.push({
          type: "menu",
          label: menu.label,
          id: menu._id,
          parentSection: sectionData.label,
          subMenuCount: menuData.subMenus.length
        });

      }
    }


    return {
      success: true,
      message: "Default menus created successfully",
      partnerId,
      createdCount: createdItems.length,
      sections: createdItems.filter(i => i.type === "section").length,
      menus: createdItems.filter(i => i.type === "menu").length,
      items: createdItems
    };

  } catch (error) {
    throw error;
  }
}

// ============================================================================
// EXPORT ALL MIGRATION FUNCTIONS
// ============================================================================

export default {
  hasExistingMenus,
  seedDefaultMenus
};