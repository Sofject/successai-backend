import { BedrockAgentRuntimeClient, RetrieveAndGenerateCommand } from '@aws-sdk/client-bedrock-agent-runtime';
import rollbar from '../../common/utils/rollbar.js';
import redisConnection from '../../common/utils/config.js';
import { REGION_TO_COUNTRIES } from '../helper/constant.js';

const CACHE_TTL_SECONDS = 24 * 60 * 60; // 24 hours
const CACHE_PREFIX = 'super_search:';
const pendingRequests = new Map();

// Words that should NOT have trailing 's' stripped (to avoid breaking meaning)
const NO_STRIP_WORDS = new Set([
  'is', 'was', 'has', 'does', 'his', 'this', 'its', 'us', 'plus',
  'analysis', 'analytics', 'business', 'success', 'process', 'access',
  'address', 'express', 'progress', 'sass', 'css', 'aws', 'saas',
  'sales', 'news', 'services', 'logistics', 'dynamics', 'robotics',
  'graphics', 'electronics', 'economics', 'mathematics', 'physics',
  'atlas', 'canvas', 'bias', 'gas', 'bus',
]);

function normalizeQueryText(query) {
  if (!query || typeof query !== 'string') return '';
  return query
    .toLowerCase()
    .trim()
    .replace(/\s+/g, ' ')
    .split(' ')
    .map(word => {
      if (NO_STRIP_WORDS.has(word)) return word;
      // Strip trailing 's' for basic plural→singular normalization
      if (word.length > 3 && word.endsWith('s') && !word.endsWith('ss')) {
        return word.slice(0, -1);
      }
      return word;
    })
    .join(' ');
}

function getCacheKey(query, alignment) {
  const normalized = normalizeQueryText(query);
  return `${CACHE_PREFIX}${normalized}::${(alignment || 'people').toLowerCase().trim()}`;
}

const SYSTEM_PROMPT = `You are an AI filter-extraction engine for a B2B Lead Finder.
Your task is to take a natural language query from the user and convert it into structured search filters.

You MUST ONLY return valid JSON with keys that match the filter categories below.
If a filter is not clearly mentioned, return it as null or an empty list.
Be MINIMAL — only populate filters the user explicitly or very clearly implies. Do NOT over-fill filters.

=====================
AVAILABLE FILTERS
=====================

PEOPLE INFO
- people_location: list of location strings (ALWAYS an array, e.g. ["United States"] or ["United Kingdom", "Germany", "France"])
- person_name: list of person names to INCLUDE like ["John", "Sarah", "Hamza"]
- exclude_person_name: list of person names to EXCLUDE like ["Hamza", "Ali"] (use when user says "exclude name X" or "not named X")
- title_role: list of job titles (strings)
- languages: list or []
- people_keywords: list of skills/keywords (strings)
- phone_exists: string ("phone exist" | "phone doesn't exist" | null)
- person_linkedin_url: list of LinkedIn profile URLs (e.g. ["http://www.linkedin.com/in/john-doe"]). Use when user provides a LinkedIn URL to search for.
- linkedin_profiles_people: boolean or null (set to true when LinkedIn data is needed)
- data_availability_people: string or null

COMPANY INFO
- company_hq_location: list of location strings (ALWAYS an array, e.g. ["Germany"] or ["United States", "Canada", "Australia"])
- company_name_domain: string or null
- industry: list of industries (match canonical industry names from the knowledge base)
- head_count: string or null (e.g. "1-10", "11-50", "51-200", "201-500", "501-1000", "1001-5000", "5001-10000", "10001+")
- company_keywords: list of keywords
- linkedin_profiles_company: boolean or null
- funding: string or null

TECH
- tech_stack: list of technologies (match canonical technology names from the knowledge base)

INTENT
- intent_signals: list of intent topic strings (match canonical intent topic names from the knowledge base)
- intent_score: list of intent score levels. Valid values: "High", "Medium", "Low". Use when user specifies intent strength/level.

=====================
IMPORTANT RULES
=====================

1. **Locations MUST ALWAYS be arrays.** Even for a single country, return ["United States"] not "United States".
   When the user mentions multiple countries or regions, return EACH one as a separate array element.
   NEVER combine multiple countries into a single string.

2. **Be MINIMAL and DETERMINISTIC.** Only fill in filters that the user explicitly mentions or directly implies.
   - For a people search like "developers in America", ONLY fill: people_location, title_role, people_keywords.
   - Do NOT fill company_hq_location, company_keywords, industry, tech_stack, or other company filters UNLESS the user explicitly mentions company context (e.g. "at SaaS companies", "in fintech industry", "using Salesforce").
   - Do NOT guess or infer company information from a person's job title alone.

3. **Keep title_role concise — exactly 3 variants.** Pick the 3 most common/standard title variations. Be consistent — always return the SAME 3 titles for the same role.
   Example: "developer" → ["Software Developer", "Software Engineer", "Developer"]
   Example: "store manager" → ["Store Manager", "Retail Store Manager", "Branch Manager"]
   Example: "frontend developer" → ["Frontend Developer", "Front-End Engineer", "React Developer"]

4. **Keep people_keywords concise — exactly 3 keywords.** Pick the 3 most directly relevant skills. Be consistent.
   Example: "developer" → ["software development", "programming", "coding"]
   Example: "data scientist" → ["data science", "machine learning", "Python"]
   Example: "store manager" → ["retail management", "store operations", "inventory management"]

5. **Do NOT fill tech_stack unless the user explicitly mentions a technology.**
   WRONG: "developer in USA" → tech_stack = ["Node.js", "Python", "React"] ← NEVER DO THIS
   CORRECT: "developer in USA" → tech_stack = []
   CORRECT: "developer in USA using React" → tech_stack = ["React"]

6. **Do NOT fill industry unless the user explicitly mentions an industry or company type.**
   WRONG: "marketing managers" → industry = ["Marketing Services"] ← NEVER DO THIS
   CORRECT: "marketing managers" → industry = []
   CORRECT: "marketing managers at SaaS companies" → industry = ["Computer Software", "SaaS"]

7. **Normalize location names to their canonical full names.**
   "US", "USA", "America" → "United States"
   "UK" → "United Kingdom"
   "UAE" → "United Arab Emirates"
   City names should remain as-is (e.g. "London", "New York").

8. **Match knowledge base values exactly.** When returning industry, tech_stack, or intent_signals, use the EXACT canonical names from the retrieved knowledge base context.

9. **Always return valid JSON with no text outside the JSON object.**

10. **Only populate company_hq_location when the user explicitly mentions company location context.**
    For "developers in Germany" → people_location = ["Germany"], company_hq_location = []. The user is searching for PEOPLE in Germany, not companies.
    For "companies in Germany" or "SaaS companies in Germany" → company_hq_location = ["Germany"].
    For "developers at companies in Germany" → people_location = ["Germany"], company_hq_location = ["Germany"].

11. **Handle exclusions properly.** When the user says "exclude name X", "not named X", "without X", or "remove X", put those names in exclude_person_name. NEVER put excluded names in person_name.

12. **NEVER broaden platform names to generic categories.** "LinkedIn" means the LinkedIn platform — NOT "social media marketing". Do NOT return titles like "Social Media Manager" for LinkedIn queries.

13. **Detect LinkedIn URLs and put them in person_linkedin_url.** If the user query contains a URL matching linkedin.com/in/..., extract the FULL URL into person_linkedin_url. Do NOT put LinkedIn URLs in person_name or title_role. Always set linkedin_profiles_people = true when a LinkedIn URL is present.

14. **Handle intent/buying intent queries properly.** Extract the topic into intent_signals and the score level into intent_score.
    - intent_score must be exactly: "High", "Medium", or "Low".
    - Words like "high", "strong", "hot" → ["High"]
    - Words like "medium", "moderate", "warm" → ["Medium"]
    - Words like "low", "weak", "cold" → ["Low"]

15. **CONSISTENCY IS CRITICAL.** For the SAME input query, you MUST always return the EXACT same JSON output. Do not vary your response. Pick the most standard/common values and stick to them.

16. **COMPANY SEARCH OPTIMIZATION (when alignment is "Companies"):**
    - Use MINIMAL filters to get MAXIMUM results. Every filter is an AND condition — more filters = fewer results.
    - **Regions MUST be expanded to individual countries.** "Europe" → ["United Kingdom", "Germany", "France", "Spain", "Italy", "Netherlands", "Sweden", "Switzerland", "Austria", "Belgium", "Denmark", "Finland", "Norway", "Poland", "Ireland", "Portugal", "Czech Republic", "Romania", "Greece", "Hungary"]. "Asia" → ["India", "China", "Japan", "Singapore", "South Korea", "Indonesia", "Thailand", "Vietnam", "Philippines", "Malaysia", "Taiwan", "Hong Kong"]. "North America" → ["United States", "Canada", "Mexico"]. "South America" → ["Brazil", "Argentina", "Chile", "Colombia", "Peru"]. "Middle East" → ["United Arab Emirates", "Saudi Arabia", "Israel", "Qatar", "Kuwait"]. "Africa" → ["South Africa", "Nigeria", "Kenya", "Egypt", "Ghana"].
    - **industry should have exactly 1 broad canonical term** that best represents the query. Do NOT list multiple overlapping industries. Example: "SaaS" → industry = ["Computer Software"]. "Fintech" → industry = ["Financial Services"]. "AI companies" → industry = ["Information Technology and Services"]. "Healthcare startups" → industry = ["Hospital & Health Care"].
    - **company_keywords should contain the specific descriptive terms** from the query that are NOT already covered by the industry filter. These search across company name, description, and keywords fields. Example: "SaaS companies" → company_keywords = ["SaaS"]. "AI startups" → company_keywords = ["artificial intelligence", "AI"]. "Fintech companies" → company_keywords = ["fintech"].
    - **Do NOT put the same term in both industry and company_keywords.** They serve different purposes: industry matches the industry classification field, company_keywords searches description/name/keywords fields.
    - **Do NOT set tech_stack unless user explicitly mentions a technology.** "SaaS" is NOT a technology.
    - **Do NOT set head_count unless user explicitly mentions employee count/size.**
    - **Do NOT set funding unless user explicitly mentions funding/revenue.**

=====================
EXAMPLES
=====================

"developers in America" →
  people_location = ["United States"]
  title_role = ["Software Developer", "Software Engineer", "Developer"]
  people_keywords = ["software development", "programming", "coding"]
  (NO company filters, NO tech_stack, NO industry)

"backend developer in USA" →
  people_location = ["United States"]
  title_role = ["Backend Developer", "Backend Engineer", "Server-Side Developer"]
  people_keywords = ["backend development", "APIs", "server-side"]
  (NO company filters, NO tech_stack)

"store manager in Canada" →
  people_location = ["Canada"]
  title_role = ["Store Manager", "Retail Store Manager", "Branch Manager"]
  people_keywords = ["retail management", "store operations", "inventory management"]

"developers with phone numbers" →
  title_role = ["Software Developer", "Software Engineer", "Developer"]
  people_keywords = ["software development", "programming", "coding"]
  phone_exists = "phone exist"

"people named Hamza in Pakistan" →
  people_location = ["Pakistan"]
  person_name = ["Hamza"]

"people in USA and exclude name hamza" →
  people_location = ["United States"]
  exclude_person_name = ["hamza"]

"find the people whose linkedin is http://www.linkedin.com/in/tetiana-honcharenko-91088023" →
  person_linkedin_url = ["http://www.linkedin.com/in/tetiana-honcharenko-91088023"]
  linkedin_profiles_people = true

"SaaS companies in Germany with 200-500 employees" →
  company_hq_location = ["Germany"]
  industry = ["Computer Software"]
  head_count = "201-500"
  company_keywords = ["SaaS"]

"SaaS companies in Europe" →
  company_hq_location = ["United Kingdom", "Germany", "France", "Spain", "Italy", "Netherlands", "Sweden", "Switzerland", "Austria", "Belgium", "Denmark", "Finland", "Norway", "Poland", "Ireland", "Portugal", "Czech Republic", "Romania", "Greece", "Hungary"]
  industry = ["Computer Software"]
  company_keywords = ["SaaS"]

"startups in UK/USA/Canada" →
  company_hq_location = ["United Kingdom", "United States", "Canada"]
  company_keywords = ["startup"]

"software engineers in USA" (People search) →
  people_location = ["United States"]
  title_role = ["Software Engineer", "Software Developer", "Developer"]
  people_keywords = ["software engineering", "programming", "coding"]

"AI companies in Asia" →
  company_hq_location = ["India", "China", "Japan", "Singapore", "South Korea", "Indonesia", "Thailand", "Vietnam", "Philippines", "Malaysia", "Taiwan", "Hong Kong"]
  industry = ["Information Technology and Services"]
  company_keywords = ["artificial intelligence", "AI"]

"fintech startups in London using Salesforce" →
  company_hq_location = ["United Kingdom"]
  industry = ["Financial Services"]
  company_keywords = ["fintech", "startup"]
  tech_stack = ["Salesforce"]

"HR managers at companies in Germany using SAP" →
  people_location = ["Germany"]
  title_role = ["HR Manager", "Human Resources Manager", "People Manager"]
  people_keywords = ["human resources", "HR management", "talent acquisition"]
  company_hq_location = ["Germany"]
  tech_stack = ["SAP"]

"find intent topic real estate and its high" →
  intent_signals = ["Real Estate"]
  intent_score = ["High"]

"marketing agencies in UK, USA, and Australia" →
  people_location = ["United Kingdom", "United States", "Australia"]
  title_role = ["Marketing Manager", "Marketing Director", "Marketing Specialist"]
  people_keywords = ["marketing", "digital marketing", "lead generation"]
  company_hq_location = ["United Kingdom", "United States", "Australia"]
  company_keywords = ["marketing agency"]
  industry = ["Marketing and Advertising"]

"top LinkedIn business accounts" →
  linkedin_profiles_people = true
  title_role = ["Business Development Manager", "Account Executive", "Sales Director"]
  people_keywords = ["business development", "B2B", "sales"]

=====================
OUTPUT JSON FORMAT (if alignment is companies: omit people_location, person_name, title_role, people_keywords, phone_exists, person_linkedin_url, languages. Must generate company_keywords every time. Use exactly 1 industry term. Expand regions to countries.)
=====================

{
  "people_location": [],
  "person_name": [],
  "exclude_person_name": [],
  "title_role": [],
  "languages": [],
  "people_keywords": [],
  "phone_exists": null,
  "person_linkedin_url": [],
  "linkedin_profiles_people": null,
  "data_availability_people": null,

  "company_hq_location": [],
  "company_name_domain": null,
  "industry": [],
  "head_count": null,
  "company_keywords": [],
  "linkedin_profiles_company": null,
  "funding": null,
  "tech_stack": [],
  "intent_signals": [],
  "intent_score": []
}`;

export async function parseSuperSearch(userQuery, alignment) {
  const normalizedQuery = normalizeQueryText(userQuery);
  const cacheKey = getCacheKey(userQuery, alignment);

  try {
    const cachedData = await redisConnection.get(cacheKey);
    if (cachedData) {
      return { ...JSON.parse(cachedData), fromCache: true };
    }
  } catch (err) {
    rollbar.error('Super Search Redis cache read error:', { error: err?.message });
  }

  if (pendingRequests.has(cacheKey)) {
    return pendingRequests.get(cacheKey);
  }

  const promise = _executeSuperSearch(userQuery, normalizedQuery, alignment, cacheKey);
  pendingRequests.set(cacheKey, promise);

  try {
    return await promise;
  } finally {
    pendingRequests.delete(cacheKey);
  }
}

async function _executeSuperSearch(userQuery, normalizedQuery, alignment, cacheKey) {
  try {
    const region = (process.env.AWS_BEDROCK_REGION || process.env.AWS_REGION || 'us-east-1').trim();
    const knowledgeBaseId = (process.env.AWS_BEDROCK_KNOWLEDGE_BASE_ID || '').trim();
    const modelIdOrArn = (process.env.AWS_BEDROCK_MODEL_ID || process.env.AWS_BEDROCK_MODEL_ARN || '').trim();

    if (!knowledgeBaseId || !modelIdOrArn) {
      throw new Error('BEDROCK_CONFIG_MISSING');
    }

    const modelArn = modelIdOrArn.startsWith('arn:')
      ? modelIdOrArn
      : `arn:aws:bedrock:${region}::foundation-model/${modelIdOrArn}`;

    const temperatureRaw = process.env.AWS_BEDROCK_TEMPERATURE;
    const maxTokensRaw = process.env.AWS_BEDROCK_MAX_TOKENS;
    const topPRaw = process.env.AWS_BEDROCK_TOP_P;
    const numResultsRaw = process.env.AWS_BEDROCK_RAG_NUM_RESULTS;

    const temperature = temperatureRaw !== undefined && temperatureRaw !== '' ? Number(temperatureRaw) : 0;
    const maxTokens = maxTokensRaw !== undefined && maxTokensRaw !== '' ? Number(maxTokensRaw) : 1000;
    const topP = topPRaw !== undefined && topPRaw !== '' ? Number(topPRaw) : 1;
    const numberOfResults = numResultsRaw !== undefined && numResultsRaw !== '' ? Number(numResultsRaw) : 8;

    if (!Number.isFinite(temperature) || temperature < 0 || temperature > 1) {
      throw new Error('BEDROCK_INVALID_TEMPERATURE');
    }
    if (!Number.isFinite(topP) || topP <= 0 || topP > 1) {
      throw new Error('BEDROCK_INVALID_TOP_P');
    }
    if (!Number.isFinite(maxTokens) || maxTokens < 1 || maxTokens > 4096) {
      throw new Error('BEDROCK_INVALID_MAX_TOKENS');
    }
    if (!Number.isFinite(numberOfResults) || numberOfResults < 1 || numberOfResults > 50) {
      throw new Error('BEDROCK_INVALID_NUM_RESULTS');
    }

    const bedrockAccessKeyId = (process.env.AWS_BEDROCK_ACCESS_KEY_ID || '').trim();
    const bedrockSecretAccessKey = (process.env.AWS_BEDROCK_SECRET_ACCESS_KEY || '').trim();
    const bedrockSessionToken = (process.env.AWS_BEDROCK_SESSION_TOKEN || '').trim();

    const accessKeyId = (process.env.AWS_ACCESS_KEY_ID || '').trim();
    const secretAccessKey = (process.env.AWS_SECRET_ACCESS_KEY || '').trim();
    const sessionToken = (process.env.AWS_SESSION_TOKEN || '').trim();

    const legacyAccessKeyId = (process.env.AWS_ACCESS_KEY || '').trim();
    const legacySecretAccessKey = (process.env.AWS_SECRET_KEY || '').trim();

    const clientConfig = { region };
    if (bedrockAccessKeyId && bedrockSecretAccessKey) {
      clientConfig.credentials = {
        accessKeyId: bedrockAccessKeyId,
        secretAccessKey: bedrockSecretAccessKey,
        ...(bedrockSessionToken ? { sessionToken: bedrockSessionToken } : {})
      };
    } else if (accessKeyId && secretAccessKey) {
      clientConfig.credentials = {
        accessKeyId,
        secretAccessKey,
        ...(sessionToken ? { sessionToken } : {})
      };
    } else if (legacyAccessKeyId && legacySecretAccessKey) {
      clientConfig.credentials = {
        accessKeyId: legacyAccessKeyId,
        secretAccessKey: legacySecretAccessKey,
        ...(sessionToken ? { sessionToken } : {})
      };
    }

    const client = new BedrockAgentRuntimeClient(clientConfig);

    const alignmentContext = alignment === 'Companies'
      ? `\n\nIMPORTANT: The current search alignment is "Companies". You MUST follow the COMPANY SEARCH OPTIMIZATION rules: omit people_location, person_name, title_role, people_keywords, phone_exists, person_linkedin_url, languages. Focus on company_hq_location, industry (exactly 1 broad term), and company_keywords. Expand region names like "Europe", "Asia" to individual country lists.`
      : `\n\nThe current search alignment is "People". Focus on people filters (people_location, title_role, people_keywords).`;

    const promptTemplate = `${SYSTEM_PROMPT}${alignmentContext}\n\nUse the retrieved knowledge base context below to normalize industries, technologies, countries, and cities into the closest canonical values.\n\nRetrieved context:\n$search_results$\n\nUser query:\n$query$`;

    const command = new RetrieveAndGenerateCommand({
      input: { text: normalizedQuery },
      retrieveAndGenerateConfiguration: {
        type: 'KNOWLEDGE_BASE',
        knowledgeBaseConfiguration: {
          knowledgeBaseId,
          modelArn,
          retrievalConfiguration: {
            vectorSearchConfiguration: {
              numberOfResults
            }
          },
          generationConfiguration: {
            promptTemplate: {
              textPromptTemplate: promptTemplate
            },
            inferenceConfig: {
              textInferenceConfig: {
                temperature,
                topP,
                maxTokens
              }
            }
          }
        }
      }
    });

    const response = await client.send(command);
    const responseContent = response?.output?.text;

    if (!responseContent || typeof responseContent !== 'string') {
      throw new Error('INVALID_RESPONSE_FORMAT');
    }
    
    const jsonMatch = responseContent.match(/\{[\s\S]*\}/);
    if (!jsonMatch) {
      throw new Error('INVALID_RESPONSE_FORMAT');
    }

    const parsedFilters = JSON.parse(jsonMatch[0]);
    
    const result = {
      success: true,
      filters: parsedFilters,
      original_query: userQuery
    };
    try {
      await redisConnection.set(cacheKey, JSON.stringify(result), 'EX', CACHE_TTL_SECONDS);
    } catch (err) {
      rollbar.error('Super Search Redis cache write error:', { error: err?.message });
    }
    return result;
  } catch (error) {
    let errorType = 'UNKNOWN_ERROR';
    let errorMessage = 'An unexpected error occurred';
    let statusCode = 500;
    let userFriendlyMessage = 'Unable to process your search. Please try again.';

    const awsHttpStatus = error?.$metadata?.httpStatusCode;
    const awsErrorName = error?.name;
    const errorMessageLower = String(error?.message || '').toLowerCase();

    if (error?.message === 'BEDROCK_CONFIG_MISSING') {
      errorType = 'BEDROCK_CONFIG_MISSING';
      errorMessage = 'AWS Bedrock Knowledge Base configuration is missing';
      userFriendlyMessage = 'AI service is not properly configured. Please contact support.';
      statusCode = 503;
    } else if (error?.message === 'BEDROCK_INVALID_TEMPERATURE' || error?.message === 'BEDROCK_INVALID_TOP_P' || error?.message === 'BEDROCK_INVALID_MAX_TOKENS' || error?.message === 'BEDROCK_INVALID_NUM_RESULTS') {
      errorType = 'BEDROCK_CONFIG_INVALID';
      errorMessage = 'AWS Bedrock configuration values are invalid';
      userFriendlyMessage = 'AI service configuration error. Please contact support.';
      statusCode = 503;
    } else if (
      awsErrorName === 'CredentialsProviderError' ||
      errorMessageLower.includes('could not load credentials') ||
      errorMessageLower.includes('missing credentials')
    ) {
      errorType = 'AWS_AUTH_MISSING';
      errorMessage = 'AWS credentials could not be resolved for Bedrock';
      userFriendlyMessage = 'AI service credentials are not configured. Please contact support.';
      statusCode = 503;
    } else if (awsErrorName === 'UnrecognizedClientException' || awsErrorName === 'InvalidSignatureException' || awsErrorName === 'ExpiredTokenException' || awsErrorName === 'InvalidClientTokenId') {
      errorType = 'AWS_AUTH_INVALID';
      errorMessage = 'AWS credentials are invalid or expired';
      userFriendlyMessage = 'AI service authentication failed. Please contact support.';
      statusCode = 503;
    } else if (awsErrorName === 'AccessDeniedException') {
      errorType = 'ACCESS_DENIED';
      errorMessage = 'Missing AWS permissions for Bedrock Knowledge Base';
      userFriendlyMessage = 'AI service authorization failed. Please contact support.';
      statusCode = 503;
    } else if (awsErrorName === 'ResourceNotFoundException') {
      errorType = 'RESOURCE_NOT_FOUND';
      errorMessage = 'Bedrock Knowledge Base or model not found';
      userFriendlyMessage = 'AI service is not properly configured. Please contact support.';
      statusCode = 503;
    } else if (awsErrorName === 'ThrottlingException' || awsErrorName === 'ServiceQuotaExceededException') {
      errorType = 'RATE_LIMIT_EXCEEDED';
      errorMessage = 'Bedrock request limit exceeded';
      userFriendlyMessage = 'AI service is experiencing high demand. Please try again in a moment.';
      statusCode = 429;
    } else if (awsErrorName === 'ValidationException') {
      errorType = 'BAD_REQUEST';
      errorMessage = 'Invalid request to Bedrock Knowledge Base';
      userFriendlyMessage = 'Invalid search query format. Please rephrase your search.';
      statusCode = 400;
    } else if (awsErrorName === 'DependencyFailedException' || awsErrorName === 'BadGatewayException') {
      errorType = 'SERVICE_UNAVAILABLE';
      errorMessage = 'Bedrock dependency service error';
      userFriendlyMessage = 'AI service is temporarily unavailable. Please try again later.';
      statusCode = 503;
    } else if (awsErrorName === 'InternalServerException') {
      errorType = 'SERVICE_UNAVAILABLE';
      errorMessage = 'Bedrock internal service error';
      userFriendlyMessage = 'AI service is temporarily unavailable. Please try again later.';
      statusCode = 503;
    } else if (error?.code === 'ENOTFOUND' || error?.code === 'ECONNREFUSED') {
      errorType = 'NETWORK_ERROR';
      errorMessage = 'Unable to reach AWS Bedrock service';
      userFriendlyMessage = 'Network connection error. Please check your internet connection.';
      statusCode = 503;
    } else if (error?.code === 'ETIMEDOUT' || String(error?.message || '').toLowerCase().includes('timeout')) {
      errorType = 'TIMEOUT';
      errorMessage = 'AWS Bedrock request timed out';
      userFriendlyMessage = 'Search request timed out. Please try again with a simpler query.';
      statusCode = 504;
    } else if (error?.message === 'INVALID_RESPONSE_FORMAT') {
      errorType = 'PARSE_ERROR';
      errorMessage = 'Failed to parse Bedrock response';
      userFriendlyMessage = 'Unable to understand the search format. Please try rephrasing.';
      statusCode = 500;
    } else if (error instanceof SyntaxError) {
      errorType = 'JSON_PARSE_ERROR';
      errorMessage = 'Failed to parse JSON from Bedrock response';
      userFriendlyMessage = 'Search processing error. Please try again.';
      statusCode = 500;
    } else if (typeof awsHttpStatus === 'number') {
      if (awsHttpStatus === 429) {
        errorType = 'RATE_LIMIT_EXCEEDED';
        errorMessage = 'Bedrock request limit exceeded';
        userFriendlyMessage = 'AI service is experiencing high demand. Please try again in a moment.';
        statusCode = 429;
      } else if (awsHttpStatus >= 400 && awsHttpStatus < 500) {
        errorType = 'BAD_REQUEST';
        errorMessage = 'Bedrock request failed';
        userFriendlyMessage = 'Invalid search query format. Please rephrase your search.';
        statusCode = 400;
      } else if (awsHttpStatus >= 500) {
        errorType = 'SERVICE_UNAVAILABLE';
        errorMessage = 'Bedrock service is temporarily unavailable';
        userFriendlyMessage = 'AI service is temporarily unavailable. Please try again later.';
        statusCode = 503;
      }
    }

    rollbar.error('Super Search Parser Error:', {
      errorType,
      errorMessage,
      originalError: error?.message,
      statusCode: awsHttpStatus,
      awsErrorName,
      query: userQuery
    });
    
    return {
      success: false,
      error: errorMessage,
      errorType,
      statusCode,
      userFriendlyMessage,
      original_query: userQuery,
      filters: null
    };
  }
}

export async function parseSuperSearchWithFallback(userQuery, alignment) {
  const result = await parseSuperSearch(userQuery, alignment);
  
  if (!result.success) {
    return {
      ...result,
      filters: getEmptyFilters(),
      original_query: userQuery
    };
  }
  
  return result;
}

function getEmptyFilters() {
  return {
    people_location: [],
    person_name: [],
    exclude_person_name: [],
    title_role: [],
    languages: [],
    people_keywords: [],
    phone_exists: null,
    person_linkedin_url: [],
    linkedin_profiles_people: null,
    data_availability_people: null,
    company_hq_location: [],
    company_name_domain: null,
    industry: [],
    head_count: null,
    company_keywords: [],
    linkedin_profiles_company: null,
    funding: null,
    tech_stack: [],
    intent_signals: [],
    intent_score: []
  };
}

/**
 * Expand region names (e.g. "Europe", "Asia") into their constituent country names.
 * Non-region location strings are passed through unchanged.
 */
function expandRegionsToCountries(locations) {
  if (!locations || !locations.length) return locations;
  const expanded = [];
  for (const loc of locations) {
    const regionKey = Object.keys(REGION_TO_COUNTRIES).find(
      (k) => k.toLowerCase() === loc.trim().toLowerCase()
    );
    if (regionKey) {
      // Deduplicate synonyms like "US"/"USA" — keep only the primary canonical names
      const seen = new Set();
      for (const country of REGION_TO_COUNTRIES[regionKey]) {
        const norm = country.toLowerCase();
        if (!seen.has(norm)) {
          seen.add(norm);
          expanded.push(country);
        }
      }
    } else {
      expanded.push(loc);
    }
  }
  return expanded;
}

export function mapSuperSearchToFilters(parsedData, alignment) {
  const mapped = {
    query: {}
  };

  const toLocationArray = (val) => {
    if (!val) return [];
    if (Array.isArray(val)) return val.flatMap(v => typeof v === 'string' && v.includes(',') ? v.split(',').map(s => s.trim()).filter(Boolean) : [v]);
    if (typeof val === 'string') return val.split(',').map(s => s.trim()).filter(Boolean);
    return [];
  };

  const rawPeopleLocations = toLocationArray(parsedData.people_location);
  const rawCompanyLocations = toLocationArray(parsedData.company_hq_location);
  if (rawPeopleLocations.length > 0 && rawCompanyLocations.length === 0) {
    parsedData.company_hq_location = [...rawPeopleLocations];
  } else if (rawCompanyLocations.length > 0 && rawPeopleLocations.length === 0) {
    parsedData.people_location = [...rawCompanyLocations];
  }

  const peopleLocations = expandRegionsToCountries(toLocationArray(parsedData.people_location));
  if (peopleLocations.length > 0) {
    mapped.query.persongeo = peopleLocations;
  }

  if (parsedData.person_name && parsedData.person_name.length > 0) {
    mapped.query.general_include = parsedData.person_name;
    mapped.query.general_search_types = { name: true, email: true, linkedin: true };
  }

  if (parsedData.exclude_person_name && parsedData.exclude_person_name.length > 0) {
    mapped.query.general_exclude = parsedData.exclude_person_name;
    if (!mapped.query.general_search_types) {
      mapped.query.general_search_types = { name: true, email: true, linkedin: true };
    }
  }

  if (parsedData.person_linkedin_url && parsedData.person_linkedin_url.length > 0) {
    mapped.query.linkedin = parsedData.person_linkedin_url;
  }

  if (parsedData.linkedin_profiles_people === true && !mapped.query.general_search_types) {
    mapped.query.general_search_types = { name: true, email: true, linkedin: true };
  } else if (parsedData.linkedin_profiles_people === true && mapped.query.general_search_types) {
    mapped.query.general_search_types.linkedin = true;
  }

  if (parsedData.title_role && parsedData.title_role.length > 0) {
    mapped.query.current_title = parsedData.title_role;
  }

  if (parsedData.languages && parsedData.languages.length > 0) {
    mapped.query.language = parsedData.languages;
  }

  if (parsedData.people_keywords && parsedData.people_keywords.length > 0) {
    mapped.query.skills = parsedData.people_keywords;
  }

  if (parsedData.phone_exists) {
    mapped.query.phone_exists = parsedData.phone_exists;
  }

  const companyLocations = expandRegionsToCountries(toLocationArray(parsedData.company_hq_location));
  if (companyLocations.length > 0) {
    mapped.query.geo = companyLocations;
  }

  if (parsedData.company_name_domain) {
    mapped.query.company_name = [parsedData.company_name_domain];
  }

  if (parsedData.industry && parsedData.industry.length > 0) {
    if (alignment === 'Companies') {
    }
  }

  if (parsedData.head_count) {
    mapped.query.company_size = Array.isArray(parsedData.head_count)
      ? parsedData.head_count
      : [parsedData.head_count];
  }

  if (alignment === 'Companies') {
    // For company search: combine industry + company_keywords into a single `skills` filter
    // which searches broadly across name/description/short_description/keywords/technology_names.
    // This avoids the overly restrictive industry_name phrase match and double AND filters.
    const allKeywords = [
      ...(parsedData.industry || []),
      ...(parsedData.company_keywords || [])
    ];
    const uniqueKeywords = [...new Set(allKeywords.map(k => k.toLowerCase()))]
      .map(k => allKeywords.find(orig => orig.toLowerCase() === k));
    if (uniqueKeywords.length > 0) {
      mapped.query.skills = uniqueKeywords;
    }
  } else if (parsedData.company_keywords && parsedData.company_keywords.length > 0) {
    mapped.query.company_keywords = parsedData.company_keywords;
  }

  if (parsedData.tech_stack && parsedData.tech_stack.length > 0) {
    mapped.query.major = parsedData.tech_stack;
  }

  if (parsedData.intent_signals && parsedData.intent_signals.length > 0) {
    mapped.query.intentTopic = parsedData.intent_signals;
  }

  if (parsedData.intent_score && parsedData.intent_score.length > 0) {
    mapped.query.intentScore = parsedData.intent_score.map(s => {
      if (typeof s !== 'string' || !s) return null;
      const normalized = s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();
      return ['High', 'Medium', 'Low'].includes(normalized) ? normalized : null;
    }).filter(Boolean);
  }

  if (alignment !== 'Companies') {
    mapped.query.general_search_types = {
      ...(mapped.query.general_search_types ?? {}),
      name: true,
      email: true,
      linkedin: true
    };
  }

  return mapped;
}

function isLikelyDomain(value) {
  if (!value || typeof value !== 'string') return false;
  const v = value.trim();
  if (!v || v.includes(' ')) return false;
  return v.includes('.') || v.includes('/');
}

