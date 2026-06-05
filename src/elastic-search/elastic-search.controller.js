import * as elasticSearchService from './elastic-search.service.js'

export const getLeadsByLinkedinUrl = async (req, res) => {
  const { linkedin_url, workspaceId, page = 1 } = req.query;
  if (!linkedin_url || !workspaceId) {
    res.status(400).json({
      message: 'Request params not found'
    });
  }

  if (page < 1) {
    return res.status(400).json({
      message: 'Page number must be greater than 0',
    });
  }

  try {
    let leadData = await elasticSearchService.getLeadsByLinkedinUrl(linkedin_url, workspaceId, page);
      res.status(200).json(leadData);
  } catch (err) {
    const statusCode = err.status || 500;    
    res.status(statusCode).json({
      message: 'Internal Server Error',
      error: err.message,
    });
  }
}

export const getLeadsByEmails = async (req, res) => {
  const { domain } = req.query;
  if(!domain)
  {
    res.status(400).json({
      message: 'Request params not found'
    });
  }

  try {
    let leadData = await elasticSearchService.getLeadsByEmail(domain);
      res.status(200).json(leadData);
  } catch (err) {    
    const statusCode = err.status || 500;  
    res.status(statusCode).json({
      message: 'An error occurred',
      error: err.message,
    });
  }
  
}
export const getLeadsByPatterns = async (req, res) => {
  // Use req.body to get data from the POST request
  const { firstName, lastName, domain } = req.body;

  // Validate that domain is provided
  if (!domain) {
      return res.status(400).json({
          message: 'Domain is required',
      });
  }

  try {
      // Call the service to get lead data based on the provided parameters
      let leadData = await elasticSearchService.getGuessedEmails(firstName, lastName, domain);
      return res.status(200).json(leadData); // Send the lead data in the response
  } catch (err) {
    const statusCode = err.status || 500;
      return res.status(statusCode).json({
          message: 'Internal Server Error',
          error: err.message, // Return the error message
      });
  }
};


export const getLeadsByPatternsWithDomain = async (req, res) => {
  const { domain, workspaceId, page = 1 } = req.query;

  if (!domain || !workspaceId) {
    return res.status(400).json({
      message: 'Request params not found'
    });
  }

  if (page < 1) {
    return res.status(400).json({
      message: 'Page number must be greater than 0',
    });
  }

  try {
    let leadData = await elasticSearchService.getLeadsByDomain(domain, workspaceId, page);
      res.status(200).json(leadData);
  } catch (err) {
    const statusCode = err.status || 500;

    res.status(statusCode).json({
      message: 'Internal Server Error',
      error: err.message,
    });
  }
}
