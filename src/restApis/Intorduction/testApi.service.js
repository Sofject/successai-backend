import WorkSpace from "../../workSpaces/models/workSpace.model.js";

export async function testApiKey(workspaceId){
  try{
    const workspace = await WorkSpace.findById({_id: workspaceId});
    if (!workspace) {
      return { status: 'fail', message: `Not found` };
    }
    return { status: 'success',  workspace: workspace};
  }catch (error)
  {
    console.log(`err`, error)
    return { status: 'fail', message: `error while testing Api` };
  }
}