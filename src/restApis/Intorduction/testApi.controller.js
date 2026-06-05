import * as testApiKeyService from "./testApi.service.js";
import { CreateErrorResponse, CreateSuccessResponse } from "../responseHelper.js";

export async function apiKeyTest(req, res) {
  try {
    const workspaceId = req.workspace._id;
    const result = await testApiKeyService.testApiKey(workspaceId);
    if (result?.status === 'success') {
      return res.status(200).json(
        CreateSuccessResponse('API key is valid', { workspaceName: result?.workspace?.name }),
      );
    } else {
      return res
        .status(404)
        .json(CreateErrorResponse(result?.message));
    }
  } catch (error) {
    rollbar.error("Error while testing api key", error);
    return res
      .status(error?.status || 500)
      .json(CreateErrorResponse('Error testing API key'));
  }
}