import axios from "axios";
import LeadsCampaign from "../leads/models/leads-campaign.model.js";
import { getRandomProxy } from '../common/services/proxy.service.js';

async function getLinkedinPersonProfile(formattedUrl, page) {
  const apiKey = process.env.ELASTIC_SEARCH_API_KEY;
  const url = process.env.ELASTIC_SEARCH_URL;

  const queryBody = {
    _source: {
      excludes: ['functions', 'education', 'employment_history']
    },
    track_total_hits: true,
    query: {
      regexp: {
        'linkedin_url.keyword': `https?://www\\.linkedin\\.com${formattedUrl}/*`
      }
    },
    size: 20,
    from: 20 * (page - 1),
  };

  let config = {
    method: 'post',
    maxBodyLength: Infinity,
    url: `${url}/companies_and_people_merged/_search`,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-cache",
      "Authorization": `ApiKey ${apiKey}`,
    },
    data: JSON.stringify(queryBody),
  };

  try {
    const response = await axios(config);
    return response
  } catch (err) {
    return { error: err.message }
  }
}

async function getLinkedinCompanyEmployees(formattedUrl, page) {
  const apiKey = process.env.ELASTIC_SEARCH_API_KEY;
  const url = process.env.ELASTIC_SEARCH_URL;

  const companySearchQuery = {
    _source: ['name', 'primary_domain'],
    query: {
      regexp: {
        'linkedin_url.keyword': `https?://www\\.linkedin\\.com${formattedUrl}/*`
      }
    },
  };

  try {
    const response = await axios({
      method: 'post',
      maxBodyLength: Infinity,
      url: `${url}/companies_and_people_merged/_search`,
      data: JSON.stringify(companySearchQuery),
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": "no-cache",
        "Authorization": `ApiKey ${apiKey}`,
      },
    });

    let hits = response.data.hits.hits;

    if (!hits.length) {
      return []
    }

    const employeeQuery = {
      _source: {
        excludes: ['functions', 'education', 'employment_history']
      },
      track_total_hits: true,
      query: {
        wildcard: {
          'email.keyword': `*@${hits[0]._source.primary_domain}`,
        }
      },
      size: 20,
      from: 20 * (page - 1),
    };

    const employeeResponse = await axios({
      method: 'post',
      maxBodyLength: Infinity,
      url: `${url}/companies_and_people_merged/_search`,
      data: JSON.stringify(employeeQuery),
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": "no-cache",
        "Authorization": `ApiKey ${apiKey}`,
      },
    });
    return [employeeResponse, hits[0]._source.name]
  } catch (err) {
    return { error: err.message }
  }
}

export async function getLeadsByLinkedinUrl(linkedinUrl, workspaceId, page) {
  let formattedUrl = new URL(linkedinUrl)
  formattedUrl = formattedUrl.pathname.endsWith('/') ? formattedUrl.pathname.slice(0, -1) : formattedUrl.pathname

  const isCompanySearch = formattedUrl.startsWith('/company')

  try {
    let response, companyName;
    if (isCompanySearch) {
      [response, companyName] = await getLinkedinCompanyEmployees(formattedUrl, page)
      if (!response) return null
    } else {
      response = await getLinkedinPersonProfile(formattedUrl, page)
    }

    let hits = response.data.hits.hits;
    let totalResults = response.data.hits.total.value;

    if (!hits.length) {
      return null;
    }

    const results = hits.map(hit => hit._source);

    const leads = results.map(result => ({
      firstName: result.first_name,
      lastName: result.last_name,
      email: result.email,
      ...result
    }))

    const leadsAlreadyAdded = (await LeadsCampaign
      .find({ workspaceId, email: { $in: leads.map(l => l.email) }})
      .select('-_id email')
      .lean()).map(l => l.email);

    leads.forEach(lead => { lead.alreadyAdded = leadsAlreadyAdded.includes(lead.email) })

    return {
      result: {
        data: leads,
        totalResults,
        ...(isCompanySearch && { companyName })
      }
    }
  } catch (error) {
    if (error.response) {    
      const { status, data } = error.response;      
    } else if (error.request) {     
      const requestDetails = error.request;  
    } else {     
      const errorMessage = error.message;      
    }
    throw error;
  }
  
}

export async function getLeadsByEmail(domain) {
  const apiKey = process.env.ELASTIC_SEARCH_API_KEY;
  const url = process.env.ELASTIC_SEARCH_URL;

  if (!domain) {
    throw new Error('Domain is required');
  }
  const proxyAgent = getRandomProxy();
  const regexPattern = `.*@${domain.replace('.', '\\.')}$`;

  const queryBody = {
    query: {
      wildcard: {
        'email.keyword': `*${domain}`
      }
    }
  };
  
  const config = {
    method: 'post',
    maxBodyLength: Infinity,
    url: `${url}/companies_and_people_merged/_search`,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-cache',
      'Authorization': `ApiKey ${apiKey}`,
    },
    data: JSON.stringify(queryBody),
    proxy: {
      host: proxyAgent.host,
      port: proxyAgent.port,
      auth: {
        username: proxyAgent.auth.username,
        password: proxyAgent.auth.password,
      },
      protocol: proxyAgent.protocol,
    },
  };

  try {
    // Make the search request
    const response = await axios(config);
    const hits = response.data.hits.hits;

    if (hits.length > 0) {
      const result = hits.map(hit => hit._source);
      return result;
    } else {
      return null;
    }
  } catch (error) {   
    if (error.response) {    
      throw new Error(`API Error: ${error.response.status} - ${JSON.stringify(error.response.data)}`);
    } else if (error.request) {     
      throw new Error('No response from the server. Please check the server status.');
    } else {     
      throw new Error(`Request setup error: ${error.message}`);
    }
  }
}

const generateEmail = (pattern, firstName, lastName, domain) => {
  return pattern
    .replace(/{f}/g, firstName.charAt(0).toLowerCase())
    .replace(/{first}/g, firstName.toLowerCase())
    .replace(/{last}/g, lastName.toLowerCase())
    .concat(`@${domain}`);
};

export async function getLeadsByPatterns(firstName, lastName, domain) {
  if (!domain || !firstName || !lastName) {
    throw new Error('Domain and name are required');
  }

  const leadsData = await LeadsByPatternsWithDomain(domain);
  if (!leadsData) {
    throw new Error('No leads found for the given domain.');
  }

  leadsData.result.patterns.forEach((pattern) => {
    delete pattern.data
    pattern.email = generateEmail(pattern.pattern, firstName, lastName, domain)
  })

  return {
    result: leadsData.result,
  };
}

export async function getGuessedEmails(firstName, lastName, domain) {
  const emailDomain = filterSubdomains(domain);

  const apiKey = process.env.ELASTIC_SEARCH_API_KEY;
  const url = process.env.ELASTIC_SEARCH_URL;

  const initialQueryBody = {
    _source: ['first_name', 'last_name', 'email'],
    track_total_hits: true,
    size: 50,
    query: {
      wildcard: {
        'email.keyword': `*@${emailDomain}`,
      }
    },
  };

  const config = {
    method: 'post',
    maxBodyLength: Infinity,
    url: `${url}/companies_and_people_merged/_search`,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-cache',
      'Authorization': `ApiKey ${apiKey}`,
    },
    data: JSON.stringify(initialQueryBody),
    timeout: 50000,
  };

  try {
    const initialResponse = await axios(config);
    const hits = initialResponse.data.hits.hits;

    if (hits.length === 0) {
      return { result: [] };
    }

    const results = hits.map(hit => hit._source);

    const uniqueResultsMap = new Map();
    results.forEach(result => {
      if (result.email && !uniqueResultsMap.has(result.email)) {
        uniqueResultsMap.set(result.email, result);
      }
    });
    const uniqueResults = Array.from(uniqueResultsMap.values());
    const patternsPercentage = calculateEmailPatternPercentage(uniqueResults, emailDomain);

    const emailPatterns = generateEmails(firstName, lastName, emailDomain);

    const patternQueryBody = {
      _source: ['first_name', 'last_name', 'email', 'email_status'],
      track_total_hits: true,
      size: 50,
      query: {
        bool: {
          must: [
            { match: { "first_name": firstName } },
            { match: { "last_name": lastName } }
          ],
          should: emailPatterns.map((emailPattern) => ({
            term: { "email.keyword": emailPattern.email }
          })),
          minimum_should_match: 1
        }
      },
    };

    const emailsInDbResponse = await axios({
      method: 'post',
      maxBodyLength: Infinity,
      url: `${url}/companies_and_people_merged/_search`,
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-cache',
        'Authorization': `ApiKey ${apiKey}`,
      },
      data: JSON.stringify(patternQueryBody),
      timeout: 50000,
    });
    const emailsInDb = emailsInDbResponse.data.hits.hits.map((hit) => hit._source);

    const result = emailPatterns.map((emailPattern) => {
      const emailInDb = emailsInDb.find((emailObj) => emailObj.email === emailPattern.email);
      let confidenceScore;

      if (emailInDb) {
        confidenceScore = emailInDb.email_status === 'verified' ? 100 : 75;
      } else {
        confidenceScore = patternsPercentage[emailPattern.pattern] ? calculateConfidenceScore(patternsPercentage[emailPattern.pattern]) : 0
      }

      return {
        confidenceScore,
        firstName,
        lastName,
        email: emailPattern.email
      }
    })

    return { result }
  } catch (err) {
    throw new Error(err.message)
  }
}

function calculateConfidenceScore(percentage) {
  const clampedPercentage = Math.min(Math.max(percentage, 0), 100);

  if (clampedPercentage > 80) return 50;
  if (clampedPercentage > 60) return 40;
  if (clampedPercentage > 40) return 30;

  return clampedPercentage;
}

function getNameVariants(name) {
  name = name.toLowerCase().trim();
  const parts = name.split(/\s+/);

  if (parts.length === 0) return [];
  if (parts.length === 1) return [parts[0]];

  return Array.from(new Set([
    parts.join(''),
    parts.join('.'),
    parts.join('-'),
    parts.join('_'),
    parts[0],
    parts[0][0] + parts[1]
  ]));
}

function generateEmails(firstName, lastName, domain) {
  const firstVariants = getNameVariants(firstName);
  const lastVariants = getNameVariants(lastName);
  const emails = new Map();

  firstVariants.forEach(first => {
    lastVariants.forEach(last => {
      if (!first || !last) return;

      [
        ['{first}.{last}', `${first}.${last}@${domain}`],
        ['{first}{last}', `${first}${last}@${domain}`],
        ['{f}{last}', `${first[0]}${last}@${domain}`],
        ['{f}.{last}', `${first[0]}.${last}@${domain}`],
        ['{last}.{first}', `${last}.${first}@${domain}`],
        ['{last}{first}', `${last}${first}@${domain}`],
        ['{l}{first}', `${last[0]}${first}@${domain}`],
        ['{l}.{first}', `${last[0]}.${first}@${domain}`],
        ['{first}_{last}', `${first}_${last}@${domain}`],
        ['{last}_{first}', `${last}_${first}@${domain}`],
        ['{first}-{last}', `${first}-${last}@${domain}`],
        ['{last}-{first}', `${last}-${first}@${domain}`],
        ['{first}', `${first}@${domain}`],
        ['{last}', `${last}@${domain}`]
      ].forEach(([pattern, email]) => emails.set(email, pattern));
    });
  });

  return Array.from(emails.entries()).map(([email, pattern]) => ({ email, pattern }));
}

function calculateEmailPatternPercentage(users, emailDomain) {
  const patternCounts = {};
  let totalMatches = 0;

  users.forEach(({ first_name: firstName, last_name: lastName, email }) => {
    const first = firstName.toLowerCase().trim();
    const last = lastName.toLowerCase().trim();
    const f = first.charAt(0);
    const l = last.charAt(0);

    const emailPatterns = {
      '{first}.{last}': `${first}.${last}@${emailDomain}`,
      '{first}{last}': `${first}${last}@${emailDomain}`,
      '{f}{last}': `${f}${last}@${emailDomain}`,
      '{f}.{last}': `${f}.${last}@${emailDomain}`,
      '{last}.{first}': `${last}.${first}@${emailDomain}`,
      '{last}{first}': `${last}${first}@${emailDomain}`,
      '{l}{first}': `${l}${first}@${emailDomain}`,
      '{l}.{first}': `${l}.${first}@${emailDomain}`,
      '{first}_{last}': `${first}_${last}@${emailDomain}`,
      '{last}_{first}': `${last}_${first}@${emailDomain}`,
      '{first}-{last}': `${first}-${last}@${emailDomain}`,
      '{last}-{first}': `${last}-${first}@${emailDomain}`,
      '{first}': `${first}@${emailDomain}`,
      '{last}': `${last}@${emailDomain}`
    };

    for (const [pattern, generatedEmail] of Object.entries(emailPatterns)) {
      if (email.toLowerCase() === generatedEmail) {
        patternCounts[pattern] = (patternCounts[pattern] || 0) + 1;
        totalMatches++;
        break;
      }
    }
  });

  const patternPercentages = {};
  for (const [pattern, count] of Object.entries(patternCounts)) {
    patternPercentages[pattern] = ((count / totalMatches) * 100).toFixed(2);
  }

  return patternPercentages;
}

export async function LeadsByPatternsWithDomain(domain, page = 1) {
  const apiKey = process.env.ELASTIC_SEARCH_API_KEY;
  const url = process.env.ELASTIC_SEARCH_URL;

  if (!domain) {
      throw new Error('Domain is required');
  }

  let hostname = domain.split('.')
  const tlddomain = hostname.slice(-2).join('.')
  const subdomain = hostname.slice(0, -2).filter((sub) => !ignoredSubDomains.includes(sub)).join('.')

  const initialQueryBody = {
    _source: {
      excludes: ['functions', 'education', 'employment_history']
    },
    track_total_hits: true,
    query: {
      bool: {
        should: [
          ...(subdomain ? [{
            wildcard: {
              'email.keyword': {
                value: `*@${subdomain}.${tlddomain}`,
                boost: 2
              }
            }
          }] : []),
          {
            wildcard: {
              'email.keyword': {
                value: `*@${tlddomain}`,
                boost: 1
              }
            }
          }
        ],
        minimum_should_match: 1
      }
    },
    size: 20,
    from: 20 * (page - 1),
  };

  const config = {
      method: 'post',
      maxBodyLength: Infinity,
      url: `${url}/companies_and_people_merged/_search`,
      headers: {
          'Content-Type': 'application/json',
          'Cache-Control': 'no-cache',
          'Authorization': `ApiKey ${apiKey}`,
      },
      data: JSON.stringify(initialQueryBody),
      timeout: 50000,
  };

  try {
      const initialResponse = await axios(config);
      const hits = initialResponse.data.hits.hits;

      if (hits.length === 0) {
          return null;
      }

      const results = hits.map(hit => hit._source);

      const uniqueResultsMap = new Map();
      results.forEach(result => {
          if (result.email && !uniqueResultsMap.has(result.email)) {
              uniqueResultsMap.set(result.email, result);
          }
      });
      const uniqueResults = Array.from(uniqueResultsMap.values());

      const uniqueLeads = uniqueResults.map(result => ({
          firstName: result.first_name,
          lastName: result.last_name,
          email: result.email,
          ...result
      })).filter(({ firstName, lastName, email }) => firstName && lastName && email);

      const patternCounts = {};

      const emailDomain = subdomain ? `${subdomain}.${tlddomain}` : tlddomain
      const altEmailDomain = tlddomain;
      uniqueLeads.forEach((lead) => {
          const { firstName, lastName, email } = lead
          const first = firstName.toLowerCase();
          const last = lastName.toLowerCase();

          const firstInitial = first.charAt(0);

          const generatePatterns = (domain) => ({
            '{f}{last}': `${firstInitial}${last}@${domain}`,
            '{last}': `${last}@${domain}`,
            '{first}': `${first}@${domain}`,
            '{f}': `${firstInitial}@${domain}`,
            '{first}.{last}': `${first}.${last}@${domain}`,
            '{last}.{first}': `${last}.${first}@${domain}`,
            '{first}{last}': `${first}${last}@${domain}`,
            '{last}{first}': `${last}${first}@${domain}`,
            '{f}{first}': `${firstInitial}${first}@${domain}`,
            '{f}.{last}': `${firstInitial}.${last}@${domain}`,
            '{last}{f}': `${last}${firstInitial}@${domain}`,
            '{first}{f}': `${first}${firstInitial}@${domain}`
        });
    
        const emailPatterns = [generatePatterns(emailDomain)];
        if (subdomain) emailPatterns.push(generatePatterns(altEmailDomain));
    
        emailPatterns.forEach((patterns) => {
          Object.entries(patterns).forEach(([patternKey, constructedEmail]) => {
              if (email.toLowerCase() === constructedEmail) {
                  if (!patternCounts[patternKey]) {
                      patternCounts[patternKey] = { count: 0, data: [] };
                  }
                  lead.emailPattern = patternKey
                  patternCounts[patternKey].count++;
                  patternCounts[patternKey].data.push(lead);
              }
          });
        })
      });

      const totalCount = uniqueLeads.length;
      const finalResults = Object.entries(patternCounts).map(([pattern, { count, data }]) => {
          const percentage = ((count / totalCount) * 100).toFixed(2);
          let confidenceScore = percentage;
          confidenceScore = Math.min(Math.max(confidenceScore, 0), 100);
 
          if (confidenceScore > 80) {
              confidenceScore = 50;
          } else if (confidenceScore > 60) {
              confidenceScore = 40;
          } else if (confidenceScore > 40) {
              confidenceScore = 30;
          }

          return { pattern, count, data, percentage, confidenceScore };
      });

      const totalPatternsMatched = finalResults.length;
      const totalCountOfAllPatterns = finalResults.reduce((sum, result) => sum + result.count, 0);

      const maxCountPattern = finalResults.reduce((max, result) => 
          result.count > (max.count || 0) ? result : max, {}
      );

      const formattedResults = {
          totalPatternsMatched,
          totalResults: initialResponse.data.hits.total.value,
          totalCount: totalCountOfAllPatterns,
          patterns: finalResults,
          max: {
              pattern: maxCountPattern.pattern || null,
              count: maxCountPattern.count || 0,
          }
      };
 
      return { result: formattedResults };

  } catch (error) {
     
      return { error: error };
  }
}

export async function getLeadsByDomain(domain, workspaceId, page = 1) {
  const apiKey = process.env.ELASTIC_SEARCH_API_KEY;
  const url = process.env.ELASTIC_SEARCH_URL;

  const emailDomain = filterSubdomains(domain);

  const initialQueryBody = {
    _source: {
      excludes: ['functions', 'education', 'employment_history']
    },
    track_total_hits: true,
    size: 20,
    from: 20 * (page - 1),
    query: {
      wildcard: {
        'email.keyword': `*@${emailDomain}`,
      },
    },
  };

  const config = {
    method: 'post',
    maxBodyLength: Infinity,
    url: `${url}/companies_and_people_merged/_search`,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-cache',
      'Authorization': `ApiKey ${apiKey}`,
    },
    data: JSON.stringify(initialQueryBody),
    timeout: 50000,
  };

  try {
    const initialResponse = await axios(config);
    const hits = initialResponse.data.hits.hits;

    if (hits.length === 0) {
      return null;
    }

    const results = hits.map(hit => hit._source);

    const uniqueResultsMap = new Map();
    results.forEach(result => {
      if (result.email && !uniqueResultsMap.has(result.email)) {
        uniqueResultsMap.set(result.email, result);
      }
    });

    const uniqueResults = Array.from(uniqueResultsMap.values());

    const uniqueLeads = uniqueResults.map(result => ({
      firstName: result.first_name,
      lastName: result.last_name,
      email: result.email,
      ...result
    })).filter(({ firstName, lastName, email }) => firstName && lastName && email);

    const leadsAlreadyAdded = (await LeadsCampaign
      .find({ workspaceId, email: { $in: uniqueLeads.map(l => l.email) }})
      .select('-_id email')
      .lean()).map(l => l.email);

    uniqueLeads.forEach(lead => { lead.alreadyAdded = leadsAlreadyAdded.includes(lead.email) })

    return {
      result: {
        data: uniqueLeads,
        totalResults: initialResponse.data.hits.total.value,
      }
    }

  } catch (error) {
    return { error: error };
  }
}

function filterSubdomains(domain) {
  let domainParts = domain.split('.')
  const tldDomain = domainParts.slice(-2).join('.')
  const subDomain = domainParts.slice(0, -2).filter((sub) => !ignoredSubDomains.includes(sub)).join('.')

  return  subDomain ? `${subDomain}.${tldDomain}` : tldDomain;
}

const ignoredSubDomains = [
  // Technical & Service-related subdomains
  'www',          // Standard web subdomain
  'mail',         // Often used for mail servers
  'smtp',         // SMTP mail server
  'pop',          // POP3 mail server
  'imap',         // IMAP mail server
  'webmail',      // Webmail interface
  'ftp',          // File Transfer Protocol
  'admin',        // Administrative panel
  'cpanel',       // Hosting control panel
  'whm',          // Web Host Manager
  'webdisk',      // Web-based file storage
  'autodiscover', // Email client auto-configuration
  'm',            // Mobile version of a site
  'ns1', 'ns2',   // Nameservers
  'api',          // API endpoints
  'cdn',          // Content delivery network
  'status',       // Status pages

  // Commonly used application-related subdomains
  'app',       // Application front-end
  'store',     // Online stores/e-commerce
  'blog',      // Company or personal blogs
  'shop',      // Alternative to store
  'portal',    // User or client portals
  'help',      // Help center or support
  'support',   // Customer support
  'docs',      // Documentation sites
  'dashboard', // User dashboards
  'account',   // User account management
  'my',        // Personalized user spaces
  'dev',       // Development environments
  'test',      // Testing environments
  'staging',   // Staging servers
  'beta',      // Beta versions of sites
  'preview'    // Preview versions of sites
];
