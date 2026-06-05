import Joi from "joi";

export function validateMenu(req, res, next) {
  const isUpdate = req.method === "PUT" || req.method === "PATCH";

  const reqField = (schema) => (isUpdate ? schema.optional() : schema.required());

  const submenuSchema = Joi.object({
    label: reqField(Joi.string().min(1)),
    path: reqField(Joi.string().min(1)),
    icon: Joi.string().allow(null, ""),
    order: Joi.number().min(0).default(0),
    openIn: reqField(Joi.string().valid("_self", "_blank")),
    isActive: Joi.boolean().default(true),
    isDefaultMenu: Joi.boolean().default(false),
  });

  const schema = Joi.object({
    type: reqField(Joi.string().valid("section", "menu")),

    label: reqField(Joi.string().trim().min(1)),
    icon: Joi.string().allow(null, ""),
    order: Joi.number().min(0).default(0),

    /* Path logic applied inside custom validator */
    path: Joi.string().allow(null,"").optional(),

    /* openIn logic applied inside custom validator */
    openIn: Joi.string().valid("_self", "_blank").allow(null),

    parentSection: Joi.when("type", {
      is: "menu",
      then: reqField(Joi.string().hex().length(24)),
      otherwise: Joi.allow(null)
    }),

    subMenus: Joi.when("type", {
      is: "menu",
      then: Joi.array().items(submenuSchema).default([]),
      otherwise: Joi.forbidden()
    }),

    isActive: Joi.boolean().default(true),
    hasSubMenus: Joi.boolean().default(false),

    createdBy: Joi.optional(),
    updatedBy: Joi.optional(),
  })
  .custom((value, helpers) => {
    const { type, path, openIn, hasSubMenus } = value;

    if (type === "section") {
      if (openIn !== null && openIn !== undefined) {
        return helpers.error("any.invalid", {
          message: "`openIn` is forbidden for section"
        });
      }
      return value;
    }

    if (type === "menu") {
      if (hasSubMenus) {
        if (path) {
          return helpers.error("any.invalid", {
            message: "'path' is not allowed when menu has subMenus"
          });
        }
        if (openIn) {
          return helpers.error("any.invalid", {
            message: "'openIn' is not allowed when menu has subMenus"
          });
        }
      } else {
        if (!path) {
          return helpers.error("any.invalid", {
            message: "'path' is required when menu has no subMenus"
          });
        }
        if (!openIn) {
          return helpers.error("any.invalid", {
            message: "'openIn' is required when menu has no subMenus"
          });
        }
      }
    }

    return value;
  });

  const { error } = schema.validate(req.body, { abortEarly: false });

  if (error) {
    return res.status(400).json({
      success: false,
      message: "Validation failed",
      errors: error.details.map((err) => err.message)
    });
  }

  next();
}
