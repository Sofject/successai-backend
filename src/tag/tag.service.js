import rollbar from "../common/utils/rollbar.js";
import Tag from "./tag.model.js";

export async function createTags(newTag, user, workspaceId) {
  try {
    const tag = await Tag.create({
      tags: newTag,
      createdBy: user,
      workspaceId: workspaceId
    });
    return tag;
  } catch (error) {
    console.error('Error adding tag to account:', error);
    rollbar.error('Error adding tag to account:', error);
    throw error;
  }
}

export async function getAllTags(query) {
    try {
      const tags = await Tag.find(query).sort({ createdAt: -1 });
      const labelsArray = tags.map(tag => ({ label: tag.tags.label }));
      return labelsArray;
    } catch (error) {
      console.error('Error adding tag to account:', error);
      rollbar.error('Error adding tag to account:', error);
      throw error;
  }    
}