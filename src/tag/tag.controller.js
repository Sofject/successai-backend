import rollbar from '../common/utils/rollbar.js';
import * as tagService from './tag.service.js'

export const createTag = async (req, res) => {
  try {
    const { tags, workspaceId } = req.body;
    const user = req.user;
    const tag = await tagService.createTags(tags, user, workspaceId);
    res.send({ message: "Tag created", tag });
  } catch (error) {
    console.error('Error creating tag:', error);
    rollbar.error('Error creating tag:', error);
  }
};

export async function getAllTags(req, res) {
  try {
   const { search, workspaceId } = req?.query
   const query = {
     'tags.label': new RegExp(search?.replace(/[^a-zA-Z0-9]/g, "\\$&"), "i"),
     workspaceId: workspaceId,
    };
   const tags = await tagService.getAllTags(query)
    return res.send(tags);
  } catch (error) {
    res.status(error).json({ message: error.message });
  }
};

export const getTagById = async (req, res) => {
  try {
    const tag = await tagService.findById(req.params.id);
    if (!tag) {
      return res.status(error).json({ message: 'Tag not found' });
    }
    res.json(tag);
  } catch (error) {
    res.status(error).json({ message: error.message });
  }
};
