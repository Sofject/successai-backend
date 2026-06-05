import axios from "axios"
import HttpErrors from "http-errors";
import EmailValidationBatch from "./models/emailValidationBulk.model.js";

export const validateSingleEmailService = async (email) => {
    try {
        const response = await axios(`${process.env.LEAD_VALIDATION_BASE_URL}/verify/email?emails=` + email);
        return response;    
    } catch (error) {
        throw new HttpErrors.InternalServerError();
    }
}

export async function getEmailBatch(batchId, withStats) {
  try {
    const emailBatch = await EmailValidationBatch.findOne({ batchId }).lean();

    if (!emailBatch) {
      throw new HttpErrors.NotFound("No batch found");
    }

    if (withStats) {
      const statusRes = await axios.get(
        `${process.env.LEAD_VALIDATION_BASE_URL}/verify/email/batch/${batchId}/status`,
        {
          headers: {
            "api-key": process.env.API_KEY,
          },
        }
      );

      const batchStatus = statusRes.data.status;

      if (batchStatus !== "completed") {
        return {
          ...emailBatch,
          status: batchStatus,
          message: "Batch is not completed yet, try again later",
        };
      }

      const resultsRes = await axios.get(
        `${process.env.LEAD_VALIDATION_BASE_URL}/verify/email/batch/${batchId}/results`,
        {
          headers: {
            "api-key": process.env.API_KEY,
          },
        }
      );

      const stats = {
        deliverable: 0,
        undeliverable: 0,
        risky: 0,
        unknown: 0,
      };

      resultsRes.data.results.forEach((email) => {
        if (stats[email.status] !== undefined) {
          stats[email.status]++;
        }
      });

      emailBatch.stats = stats;
      emailBatch.results = resultsRes.data.results;
    }

    return emailBatch;
  } catch (error) {
    console.error("🚀 ~ getEmailBatch ~ err:", error.response?.data || error.message);

    if (error.response) {
      throw new HttpErrors.BadRequest(error.response.data.message || "Bad request");
    } else if (error.request) {
      throw new HttpErrors.ServiceUnavailable("Validation API did not respond");
    } else {
      throw new HttpErrors.InternalServerError(error.message);
    }
  }
}


/*
export async function getEmailBatchResult(batchId) {
  const emailBatch = await EmailValidationBatch.findOne({ batchId });

  if (!emailBatch) throw new HttpErrors.NotFound("No batch found");

  const batchResult = await axios.get(`${process.env.LEAD_VALIDATION_BASE_URL}/verify/email/${batchId}`)

  return batchResult.data;
}
*/
 export async function getEmailBatchResult(batchId) {
    try {
      const emailBatch = await EmailValidationBatch.findOne({ batchId }).lean();
      
      if (!emailBatch) {
        throw new HttpErrors.NotFound('Batch not found');
      }

      if (emailBatch.status !== 'completed') {
        throw new HttpErrors.BadRequest('Batch is not completed yet');
      }

      const response = await axios.get(
        `${process.env.LEAD_VALIDATION_BASE_URL}/verify/email/batch/${batchId}/results`,
        {
          headers: {
            'api-key': process.env.API_KEY
          },
          timeout: 15000
        }
      );

      const apiResults = response.data;

      return {
        data: {
          batchId: apiResults.batchId,
          status: apiResults.status,
          quantity: apiResults.quantity,
          processedCount: apiResults.processedCount,
          completedAt: apiResults.completedAt,
          results: apiResults.results.map(result => ({
            email: result.email,
            status: result.status,
            reason: result.reason,
            domain: result.domain,
            account: result.account,
            dns: result.dns,
            provider: result.provider,
            score: result.score,
            toxic: result.toxic,
            updatedAt: result.updatedAt
          }))
        }
      };

    } catch (error) {
      console.error('Get batch results error:', error.response?.data || error.message);

      if (error.response?.status === 404) {
        throw new HttpErrors.NotFound('Batch not found in validation service');
      } else if (error.response) {
        throw new HttpErrors.BadRequest(error.response.data.message || 'Validation API error');
      } else if (error.request) {
        // If API is unavailable but we have results in our DB, return those
        const emailBatch = await EmailValidationBatch.findOne({ batchId }).lean();
        if (!emailBatch) {
          throw new HttpErrors.NotFound('Batch not found');
        }
        
        if (emailBatch.results && emailBatch.results.length > 0) {
          return {
            batchId: emailBatch.batchId,
            status: 'completed',
            quantity: emailBatch.quantity,
            processedCount: emailBatch.processedCount,
            completedAt: emailBatch.completedAt?.toISOString(),
            results: emailBatch.results
          };
        }
        
        throw new HttpErrors.ServiceUnavailable('Validation API is unavailable and no local results found');
      } else {
        throw new HttpErrors.InternalServerError('Failed to retrieve batch results');
      }
    }
  }

export async function createEmailBatch(batchName, batchId, userId, workspaceId, quantity) {
  const response = await EmailValidationBatch.create({
    batchName,
    batchId,
    user: userId,
    workspace: workspaceId,
    quantity,
  });
  return response;
}

export async function deleteEmailBatch(batchId, workspaceId, userId) {
  await EmailValidationBatch.deleteOne({ workspace: workspaceId, user: userId, batchId });
  return { message: "Email batch removed" }
}
