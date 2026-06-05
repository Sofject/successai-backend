import axios from "axios";
import LeadSaved from "../models/leads.saved.model.js";
import CompanySaved from "../models/company-saved.js";
import _ from "lodash";
import { stringify, parse } from 'flatted';
import leadfinderRedisConnection from "../leadFinderRedisClient.js";
import { countryVariants } from "../filterConfig.js";
import { COUNTRY_SYNONYMS, matchAgainstMap, matchAgainst, titles, departments, employee_count, annual_revenue, total_funding, REGION_TO_COUNTRIES } from "./constant.js";
import locationMap from "./locationMap.json" with { type: "json" };
import { createLinkedInVariants } from "./filterData.js";
const redisClient = leadfinderRedisConnection;

let bypassCache = true;
if (process.env.NODE_ENV === 'production') {
  bypassCache = false;
}

export const seperateTermsAndMatches = (strings) => {
  const terms = [];
  const matches = [];
  strings.forEach((string) => {
    string.match(/^".*"$/)
      ? terms.push(string.replace(/^"|"$/g, ""))
      : matches.push(string);
  });
  return { terms, matches };
};

export const getWeeklyTimestamp = () => {
  const now = new Date();
  const day = now.getUTCDay();
  const daysUntilMonday = (day === 0) ? 1 : (8 - day); // Days until the next Monday
  const nextMonday = new Date(now.getTime() + daysUntilMonday * 24 * 60 * 60 * 1000);
  nextMonday.setUTCHours(0, 0, 0, 0);
  return nextMonday.getTime();
};

const sanitizeStringReverse = (input) => {
  return input
    ?.replace(/&/g, "and")
    ?.replace(/\|\|/g, "or")
    ?.trim();
};

const sanitizeString = (input) => {
  return input
    .replace(/\band\b/gi, "&")
    .replace(/\bor\b/gi, "||")
    .trim();
}

// returns list containing the original location plus any known synonyms/ISO codes
const getLocationVariants = (location) => {
  if (!location) return [];
  const normalized = location.trim().toLowerCase();
  const variants = new Set([location]);

  Object.entries(locationMap).forEach(([country, synonyms]) => {
    const allNames = [country, ...(synonyms || [])];
    const matches = allNames.some((name) => name?.toLowerCase() === normalized);
    if (matches) {
      allNames.forEach((name) => name && variants.add(name));
    }
  });

  return Array.from(variants);
};
const normalizeExactMatchValue = (value) => {
  if (value == null) return "";

  return String(value)
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .replace(/\/$/, "");
};

const includesExactMatch = (values = [], candidate) => {
  const normalizedCandidate = normalizeExactMatchValue(candidate);

  if (!normalizedCandidate) return false;

  return values.some((value) => normalizeExactMatchValue(value) === normalizedCandidate);
};

const getPersonExactMatchScore = (person = {}, filteredParams = {}) => {
  let score = 0;

  if (filteredParams?.name && includesExactMatch([filteredParams.name], person?.name)) {
    score += 10;
  }

  if (Array.isArray(filteredParams?.titles) && includesExactMatch(filteredParams.titles, person?.title)) {
    score += 6;
  }

  if (Array.isArray(filteredParams?.linkedInUrl) && includesExactMatch(filteredParams.linkedInUrl, person?.linkedin_url)) {
    score += 8;
  }

  const organizationName = person?.organization?.name || person?.company;
  if (filteredParams?.companyName && includesExactMatch([filteredParams.companyName], organizationName)) {
    score += 7;
  }

  const organizationDomain = person?.organization?.primary_domain;
  if (Array.isArray(filteredParams?.company_domains) && includesExactMatch(filteredParams.company_domains, organizationDomain)) {
    score += 9;
  }

  return score;
};

const getCompanyExactMatchScore = (company = {}, filteredParams = {}) => {
  let score = 0;

  if (filteredParams?.orgName && includesExactMatch([filteredParams.orgName], company?.name)) {
    score += 10;
  }

  if (Array.isArray(filteredParams?.domainNames) && includesExactMatch(filteredParams.domainNames, company?.primary_domain)) {
    score += 9;
  }

  if (Array.isArray(filteredParams?.company_linkedin) && includesExactMatch(filteredParams.company_linkedin, company?.linkedin_url)) {
    score += 8;
  }

  return score;
};

const prioritizeExactMatches = (records = [], getScore) => {
  return [...records].sort((left, right) => {
    const rightScore = getScore(right);
    const leftScore = getScore(left);

    if (rightScore !== leftScore) {
      return rightScore - leftScore;
    }

    return 0;
  });
};

export async function fetchSearchDataFromCenteralDataBase({ filteredParams, search_after, batchId, remainingCount, newTab = false }) {
  // let batchId = null;

  //console.log("Filtered Params:", filteredParams);
  const {
    name,
    states,
    locations,
    titles,
    management_levels,
    departments,
    matchedSkill,
    industries,
    technologies,
    company_domains,
    exclude_company_domains,
    employee_count,
    city,
    annual_revenue,
    total_funding,
    funding_range,
    funding_date,
    show_intent,
    languages,
    must_languages,
    companyName,
    linkedInUrl,
    excludeLinkedInUrl,
    companyLinkedInUrl, 
    excludeCompanyLinkedInUrl,
    intentScores,
    intent,
    intentTopic,
    keywords,
    exclude_keywords,
    company_keywords,
    exclude_company_keywords,
    skills_operator,
    all_results,
    start,
    end,
    startFrom,
    per_page,
    // exclusion parameters
    excludeLocations,
    excludeCity,
    excludeTitles,
    excludeIndustries,
    excludeStates,
    person_locations,
    person_states,
    person_city,
    excludePersonLocations,
    excludePersonStates,
    excludePersonCity,
    general_include,
    general_exclude,
    general_search_types,
    phone_exists,
    isKnown,
  } = filteredParams;

  // const proxyAgent = getRandomProxy();
  const low = Array.from({ length: 35 }, (v, i) => i + 1);        // Low: 1 to 35
  const medium = Array.from({ length: 30 }, (v, i) => i + 36);     // Medium: 36 to 65
  const high = Array.from({ length: 35 }, (v, i) => i + 66);       // High: 66 to 100

  let mergedScores = [];

  // Checking for "Low"
  if (intentScores?.includes("Low")) {
    mergedScores = mergedScores.concat(low);
  }

  // Checking for "Medium" (corrected spelling)
  if (intentScores?.includes("Medium")) {
    mergedScores = mergedScores.concat(medium);
  }

  // Checking for "High"
  if (intentScores?.includes("High")) {
    mergedScores = mergedScores.concat(high);
  }

  // Remove duplicates and sort in ascending order
  mergedScores = [...new Set(mergedScores)].sort((a, b) => a - b);

  // console.log(mergedScores);

  // Only use industry_tag_id terms query for numeric IDs
  const industryTermsQuery = industries && industries.length > 0 && industries.every(id => !isNaN(id)) ? [
    {
      terms: {
        "industry_tag_id.keyword": industries
      }
    }
  ] : [];
  
  const industryMultiMatchQueries = (industries || []).map(industry => ({
    multi_match: {
      query: industry,
      type: "phrase",
      fields: ["industry", "short_description", "keywords", "name"]
    }
  }));
  
  // Combined array containing both query types
  const industryQueries = [...industryTermsQuery, ...industryMultiMatchQueries];

  const domainQueries = (company_domains || []).flatMap((domain) => [
    {
      match_phrase: domain.includes('.') || domain.startsWith('www.') || domain.includes('http')
        ? { "primary_domain": domain }
        : { "name": domain },
    },
    !(domain.includes('.') && domain.startsWith('www.') && domain.includes('http')) && {
      match_phrase: { "ticker": domain }
    }
  ].filter(Boolean));

  const excludeDomainQueries = (exclude_company_domains || []).flatMap((domain) => [
    {
      match_phrase: domain.includes('.') || domain.startsWith('www.') || domain.includes('http')
        ? { "primary_domain": domain }
        : { "name": domain },
    },
    !(domain.includes('.') && domain.startsWith('www.') && domain.includes('http')) && {
      match_phrase: { "ticker": domain }
    }
  ].filter(Boolean));


  const fundingQueries = (total_funding || []).map((funding) => ({
    match: { "total_funding": funding },
  }));

  // const revenueQueries = (annual_revenue || []).map((revenue) => ({
  //   match: { "organization.annual_revenue": revenue },
  // }));

  const annualRevenueRangeQuery =
    annual_revenue?.length === 2
      ? {
        range: {
          "annual_revenue": {
            gte: annual_revenue[0], // Minimum value
            lte: annual_revenue[1], // Maximum value
          },
        },
      }
      : null

  const keywordQueries = (keywords || []).map((keyword) => ({
    multi_match: {
      query: keyword,
      fields: ["name", "title", "company", "email"],
    },
  }));

  const excludeKeywordQuery = (exclude_keywords || []).map((keyword) => ({
    multi_match: {
      query: keyword,
      fields: ["name", "title", "company", "email"],
    },
  }))

  const companyKeywordsQueries = (company_keywords || []).map((keyword) => ({
    multi_match: {
      query: keyword,
      fields: ["name", "short_description", "seo_description", "keywords", "industries"],
    },
  }));

  const excludeCompanyKeywordsQueries = (exclude_company_keywords || []).map((keyword) => ({
    multi_match: {
      query: keyword,
      fields: ["name", "short_description", "seo_description", "keywords", "industries"],
    },
  }));

  const jobTitles = [
    'chief executive officer (ceo)',
    'chief operating officer (coo)',
    'chief financial officer (cfo)',
    'chief marketing officer (cmo)',
    'chief technology officer (cto)',
    'chief information officer (cio)',
    'chief sales officer (cso)',
    'chief revenue officer (cro)',
  ]

  const extractAbbreviation = (title) => {
    const match = title?.match(/\(([^)]+)\)/);
    return match ? match[1] : null;
  };

  const titleQueries = (titles || []).flatMap((title) => {
    const sanitizedTitle = sanitizeStringReverse(title);

    const jobTitle = jobTitles?.find((job) => {
      const jobLower = job?.toLowerCase();
      const abbr = extractAbbreviation(job)?.toLowerCase();
      return jobLower === sanitizedTitle?.toLowerCase() ||
        abbr === sanitizedTitle?.toLowerCase();
    });

    if (jobTitle) {
      const abbreviation = extractAbbreviation(jobTitle);
      const withoutAbbreviation = sanitizeStringReverse(jobTitle?.replace(/\s*\([^)]*\)/, '').trim());

      return [
        { multi_match: { query: sanitizeStringReverse(jobTitle), type: "phrase", fields: ["title"] } },
        withoutAbbreviation && { multi_match: { query: withoutAbbreviation, type: "phrase", fields: ["title"] } },
        abbreviation && { multi_match: { query: sanitizeStringReverse(abbreviation), type: "phrase", fields: ["title"] } },
      ].filter(Boolean);
    }

    return [{ multi_match: { query: sanitizedTitle, type: "phrase", fields: ["title"] } }];
  });

  const managementLevelQueries = (management_levels || []).flatMap((level) => {
    // If management level is "c-suite", generate queries for all C-suite positions
    if (level.toLowerCase() === 'c-suite') {
      return jobTitles.flatMap(jobTitle => {
        const abbreviation = extractAbbreviation(jobTitle);
        const withoutAbbreviation = sanitizeStringReverse(jobTitle?.replace(/\s*\([^)]*\)/, '').trim());

        return [
          { multi_match: { query: sanitizeStringReverse(jobTitle), type: "phrase", fields: ["title"] } },
          withoutAbbreviation && { multi_match: { query: withoutAbbreviation, type: "phrase", fields: ["title"] } },
          abbreviation && { multi_match: { query: sanitizeStringReverse(abbreviation), type: "phrase", fields: ["title"] } },
        ].filter(Boolean);
      });
    }

    // For other management levels, return regular query
    return [{
      multi_match: {
        query: level,
        fields: ["title"],
      },
    }];
  });

  const locationQueries = (locations || []).map((location) => ({
    multi_match: {
      query: location,
      fields: ["country", "state", "city"],
      type: "phrase_prefix",
    },
  }));

  const normalizeLocation = (location) =>
    location.replace(/\s+(State|City)$/, ""); // Removes "State" or "City" at the end

  const normalizedStates = (states || []).map(normalizeLocation);
  const normalizedCities = (city || []).map(normalizeLocation);

  const stateQueries = normalizedStates.map((state) => ({
    multi_match: {
      query: state,
      fields: ["state"],
      type: "phrase"
    },
  }));

  const cityQueries = normalizedCities.map((city) => ({
    multi_match: {
      query: city,
      fields: ["city"],
      type: "phrase"
    },
  }));

  // person location queries
  const personLocationQueries = (person_locations || []).flatMap((location) => {
    const countrySynonym = COUNTRY_SYNONYMS.find((country) =>
      country.synonyms.includes(location)
    );
    if (countrySynonym) {
      // Expand to search ALL country synonyms with exact match
      return {
        bool: {
          should: countrySynonym.synonyms.map((synonym) => ({
            term: {
              "country.keyword": synonym,
            },
          })),
          minimum_should_match: 1,
        },
      };
    } else {
      return {
        multi_match: {
          query: location,
          fields: ["country", "state", "city"],
          type: "cross_fields",
          operator: "and",
        },
      };
    }
  });

  const normalizedPersonStates = (person_states || []).map(normalizeLocation);
  const normalizedPersonCities = (person_city || []).map(normalizeLocation);

  const personStateQueries = (normalizedPersonStates || []).map((state) => ({
    multi_match: {
      query: state,
      fields: ["state"],
      type: "phrase"
    },
  }));

  const personCityQueries = (normalizedPersonCities || []).map((city) => ({
    multi_match: {
      query: city,
      fields: ["city"],
      type: "phrase"
    },
  }));

  const departmentQueries = (departments || []).map((department) => ({
    multi_match: {
      query: sanitizeString(department),
      fields: ["departments", "subdepartments"],
      type: "phrase",
    },
  }));

  // const intentQueries = (intent || []).map((intent) => ({
  //   multi_match: {
  //     query: intent,
  //     fields: ["intent.category"],
  //   },
  // }));

  const intentTopicQueries = (intentTopic || []).map((intentTopic) => ({
    term: {
      "intent.topic.keyword": intentTopic,
    },
  }));

  const scoreRanges = {
    High: { gte: 76, lte: 100 },
    Medium: { gte: 63, lte: 75 },
    Low: { gte: 0, lte: 62 },
  };

  const intentScoreQueries = (intentScores || []).flatMap((score) =>
    scoreRanges[score]
      ? [
        {
          range: {
            "intent.composite_score": scoreRanges[score],
          },
        },
      ]
      : []
  );

  // If intentTopic is provided, include intentScoreQueries
  if (intentTopic && intentTopic.length > 0) {
    // If no intentScores are provided, default to 0 - 100
    if (!intentScores || intentScores.length === 0) {
      intentScoreQueries.push({
        range: {
          "intent.composite_score": {
            gte: 0,
            lte: 100,
          },
        },
      });
    }
  }

  const intentQueries = [];

  if (intentTopicQueries.length > 0 || intentScoreQueries.length > 0) {
    intentQueries.push({
      nested: {
        path: "intent",
        query: {
          bool: {
            must: [
              ...(intentTopicQueries.length > 0
                ? [
                  {
                    terms: {
                      "intent.topic.keyword": intentTopic || [],
                    },
                  },
                ]
                : []),
              ...(intentScoreQueries.length > 0
                ? [
                  {
                    bool: {
                      should: intentScoreQueries,
                      minimum_should_match: 1,
                    },
                  },
                ]
                : []),
            ],
          },
        },
        inner_hits: {
          _source: {},
        },
      },
    });
  }
  const technologiesQueries = (technologies || []).map((technology) => ({
    multi_match: {
      query: technology,
      fields: [
        "technology_names",
        "current_technologies.name",
      ],
    },
  }));
  //languages

  const languagesQueries = (languages || []).map((language) => ({
    multi_match: {
      query: language,
      fields: [
        "languages",
      ],
    },
  }));

  const mustLanguagesQueries = (must_languages || []).map((language) => ({
    match: {
      languages: language, // Match each language individually
    },
  }));

  // Combine must_languages queries into a single bool query with "must"
  const mustLanguagesCombinedQuery = must_languages?.length
    ? {
      bool: {
        must: mustLanguagesQueries
      },
    }
    : null

  const rangeQueries = (employee_count || []).map((employeeRange) => {
    const [min, max] = employeeRange.split(",").map(Number);
    return {
      range: {
        "estimated_num_employees": {
          gte: min,
          lte: max,
        },
      },
    };
  });

  const companyNameQueries = companyName
    ? { match: { "name": { query: companyName, operator: "and" } } }
    : null;


  const linkedInUrlQueries = linkedInUrl && linkedInUrl.length > 0
    ? {
      bool: {
        should: linkedInUrl.flatMap(url => {
          const variants = createLinkedInVariants(url);
          return variants.map(variant => ({
            term: {
              "linkedin_url.keyword": variant
            }
          }));
        }),
        minimum_should_match: 1
      }
    }
    : null;

  const excludeLinkedInQueries = (excludeLinkedInUrl || []).flatMap(profile => {
    const variants = createLinkedInVariants(profile);
    return variants.map(variant => ({
      term: {
        "linkedin_url.keyword": variant
      }
    }));
  });

  // Company LinkedIn URL queries
  const companyLinkedInUrlQueries = companyLinkedInUrl && companyLinkedInUrl.length > 0
    ? {
      bool: {
        should: companyLinkedInUrl.flatMap(url => {
          const variants = createLinkedInVariants(url);
          return variants.map(variant => ({
            term: {
              "linkedin_url.keyword": variant
            }
          }));
        }),
        minimum_should_match: 1
      }
    }
    : null;

  const excludeCompanyLinkedInQueries = (excludeCompanyLinkedInUrl || []).flatMap(profile => {
    const variants = createLinkedInVariants(profile);
    return variants.map(variant => ({
      term: {
        "linkedin_url.keyword": variant
      }
    }));
  });

  const nameQueries = name
    ? [
      {
        multi_match: {
          query: name,
          fields: ["name"],
          type: "phrase",
        },
      },
    ]
    : null;

  // funding range query
  const fundingRangeQuery = funding_range ? {
    bool: {
      should: [
        {
          range: {
            "total_funding": {
              gte: funding_range[0],
              lte: funding_range[1]
            }
          }
        }
      ],
      minimum_should_match: 1
    }
  } : null;

  // funding date query
  const fundingDateQuery = funding_date ? {
    bool: {
      should: [
        {
          range: {
            "latest_funding_round_date": {
              format: "yyyy-MM-dd HH:mm:ss||strict_date_optional_time||epoch_millis",
              gte: funding_date[0],
              lte: funding_date[1]
            }
          }
        }
      ],
      minimum_should_match: 1
    }
  } : null;

  // Exclude queries
  const normalizedExcludeStates = (excludeStates || []).map(normalizeLocation);
  const normalizedExcludeCities = (excludeCity || []).map(normalizeLocation);
  
  const excludeLocationQueries = (excludeLocations || []).map((location) => ({
    multi_match: {
      query: location,
      fields: ["country", "state", "city"],
      type: "phrase",
    },
  }));

  const excludeCityQueries = (normalizedExcludeCities || []).map((city) => ({
    match_phrase: {
      "city": city
    } 
  }));

  const excludeStateQueries = (normalizedExcludeStates || []).map((state) => ({
    bool: {
      must: [
        {
          multi_match: {
            query: state,
            type: "phrase",
            fields: ["city", "state", "country"],
          },
        },
      ],
    }, 
  }));

  const nomalizedExcludePersonStates = (excludePersonStates || []).map(normalizeLocation);
  const nomalizedExcludePersonCities = (excludePersonCity || []).map(normalizeLocation);

  const personExcludeLocationQueries = (excludePersonLocations || []).flatMap((location) => {
    const variants = getLocationVariants(location);
    if (!variants.length) return [];

    return [
      { terms: { "country.keyword": variants } },
      { terms: { "state.keyword": variants } },
      { terms: { "city.keyword": variants } },
    ];
  });

  const personExcludeCityQueries = (nomalizedExcludePersonCities || []).map((city) => ({
    match_phrase: {
      "city": city
    }
  }));

  const personExcludeStateQueries = (nomalizedExcludePersonStates || []).map((state) => ({
    bool: {
      must: [
        {
          multi_match: {
            query: state,
            type: "phrase",
            fields: ["city", "state", "country"],
          },
        },
      ],
    }
  }));

  const excludeTitleQueries = (excludeTitles || []).flatMap((title) => {
    const sanitizedTitle = sanitizeStringReverse(title);

    const jobTitle = jobTitles?.find((job) => {
      const jobLower = job?.toLowerCase();
      const abbr = extractAbbreviation(job)?.toLowerCase();
      return jobLower === sanitizedTitle?.toLowerCase() ||
        abbr === sanitizedTitle?.toLowerCase();
    });

    if (jobTitle) {
      const abbreviation = extractAbbreviation(jobTitle);
      const withoutAbbreviation = sanitizeStringReverse(jobTitle?.replace(/\s*\([^)]*\)/, '').trim());

      return [
        { multi_match: { query: sanitizeStringReverse(jobTitle), type: "phrase", fields: ["title"] } },
        withoutAbbreviation && { multi_match: { query: withoutAbbreviation, type: "phrase", fields: ["title"] } },
        abbreviation && { multi_match: { query: sanitizeStringReverse(abbreviation), type: "phrase", fields: ["title"] } },
      ].filter(Boolean);
    }

    return [{ multi_match: { query: sanitizedTitle, type: "phrase", fields: ["title"] } }];
  });

  const excludeIndustryTermsQuery = excludeIndustries && excludeIndustries.length > 0 ? [
    {
      terms: {
        "industry_tag_id.keyword": excludeIndustries
      }
    }
  ] : [];
  
  const excludeIndustryMultiMatchQueries = (excludeIndustries || []).map(industry => ({
    multi_match: {
      query: industry,
      type: "phrase",
      fields: ["industry"]
    }
  }));
  
  // Combined array containing both query types
  const excludeIndustryQueries = [...excludeIndustryTermsQuery, ...excludeIndustryMultiMatchQueries];

  // General search queries
  const getGeneralSearchFields = (searchTypes) => {
    const fields = [];
    if (searchTypes?.name) fields.push("name");
    if (searchTypes?.email) fields.push("email");  
    if (searchTypes?.linkedin) fields.push("linkedin_url");
    return fields.length > 0 ? fields : ["name", "email"]; // Default to name and email
  };

  const generalIncludeQueries = (general_include || []).map((term) => ({
    multi_match: {
      query: term,
      type: "phrase",
      fields: getGeneralSearchFields(general_search_types),
    },
  }));

  const generalExcludeQueries = (general_exclude || []).map((term) => ({
    multi_match: {
      query: term,
      type: "phrase", 
      fields: getGeneralSearchFields(general_search_types),
    },
  }));

  const shouldQueries = [
    // Person-level queries
    ...(nameQueries ? [{ bool: { should: nameQueries, minimum_should_match: 1 } }] : []),

    ...(personLocationQueries.length
      ? [{ bool: { should: personLocationQueries, minimum_should_match: 1 } }]
      : []),
    ...(personStateQueries.length
      ? [{ bool: { should: personStateQueries } }]
      : []),
    ...(personCityQueries.length
      ? [{ bool: { should: personCityQueries } }]
      : []),
    ...(titleQueries.length
      ? [{ bool: { should: titleQueries, minimum_should_match: 1 } }]
      : []),
    ...(managementLevelQueries.length
      ? [{ bool: { should: managementLevelQueries, minimum_should_match: 1 } }]
      : []),
    ...(languagesQueries.length
      ? [{ bool: { should: languagesQueries } }]
      : []),
    ...(departmentQueries.length
      ? [{ bool: { should: departmentQueries } }]
      : []),
    ...(keywordQueries.length
      ? skills_operator === 'and'
        ? [{ bool: { must: keywordQueries } }] 
        : [{ bool: { should: keywordQueries, minimum_should_match: 1 } }]  
      : []),
    // General search include queries
    ...(generalIncludeQueries.length
      ? [{ bool: { should: generalIncludeQueries, minimum_should_match: 1 } }]
      : []),

    // Organization-level queries (need has_parent)
    ...(locationQueries.length
      ? [{
        has_parent: {
          parent_type: "company",
          query: {
            bool: {
              should: locationQueries,
              minimum_should_match: 1
            }
          },
          score: true
        }
      }]
      : []),

    ...(stateQueries.length
       ? [{
        has_parent: {
          parent_type: "company",
          query: {
            bool: {
              should: stateQueries,
              minimum_should_match: 1
            }
          },
          score: true
        }
      }]
      : []),

    ...(cityQueries.length
      ? [{
        has_parent: {
          parent_type: "company",
          query: {
            bool: {
              should: cityQueries,
              minimum_should_match: 1
            }
          },
          score: true
        }
      }]
      : []),  

    ...(companyKeywordsQueries.length
      ? [{
        has_parent: {
          parent_type: "company",
          query: {
            bool: {
              should: companyKeywordsQueries,
              minimum_should_match: 1
            }
          },
          score: true
        }
      }]
      : []),

    ...(technologiesQueries.length
      ? [{
        has_parent: {
          parent_type: "company",
          query: {
            bool: {
              should: technologiesQueries,
              minimum_should_match: 1
            }
          },
          score: true
        }
      }]
      : []),

    ...(domainQueries.length
      ? [{
        has_parent: {
          parent_type: "company",
          query: {
            bool: {
              should: domainQueries,
              // minimum_should_match: 1
            }
          },
          // score: true
        }
      }]
      : []),

    ...(industryQueries.length
      ? [{
        has_parent: {
          parent_type: "company",
          query: {
            bool: {
              should: industryQueries,
              minimum_should_match: 1
            }
          },
          score: true
        }
      }]
      : []),

    ...(fundingQueries.length
      ? [{
        has_parent: {
          parent_type: "company",
          query: {
            bool: {
              should: fundingQueries,
              minimum_should_match: 1
            }
          },
          score: true
        }
      }]
      : []),

    ...(rangeQueries.length
      ? [{
        has_parent: {
          parent_type: "company",
          query: {
            bool: {
              should: rangeQueries,
              minimum_should_match: 1
            }
          },
          score: true
        }
      }]
      : []),

    ...(annualRevenueRangeQuery
      ? [{
        has_parent: {
          parent_type: "company",
          query: annualRevenueRangeQuery,
          score: true
        }
      }]
      : []),

    ...(fundingRangeQuery
      ? [{
        has_parent: {
          parent_type: "company",
          query: fundingRangeQuery,
          score: true
        }
      }]
      : []),

    ...(fundingDateQuery
      ? [{
        has_parent: {
          parent_type: "company",
          query: fundingDateQuery,
          score: true
        }
      }]
      : []),

    ...(intentQueries.length
      ? [{
        has_parent: {
          parent_type: "company",
          query: {
            bool: {
              should: intentQueries,
              minimum_should_match: 1
            }
          },
          score: true
        }
      }]
      : []),

      ...(companyLinkedInUrlQueries
    ? [{
        has_parent: {
          parent_type: "company",
          query: companyLinkedInUrlQueries,
          score: true
        }
      }]
    : [])
  ];
  // console.log('11111111111111111111111111111111111111111111111111', employee_count)
  const apiKey = process.env.ELASTIC_SEARCH_API_KEY;
  const url = process.env.ELASTIC_SEARCH_URL;

  // Set up pagination (1 record per page)
  const from = !all_results ? (startFrom - 1) * per_page : startFrom;
  // Initialize the main bool query
  const bool = {
    should: [],
    minimum_should_match: 1,
  };

  // Process locations
  const { terms: locTerms, matches: locMatches } = seperateTermsAndMatches(
    locations || []
  );
  if (locTerms.length) {
    matchAgainstMap.locations.forEach((field) => {
      bool.should.push({
        terms: {
          [`${field}.keyword`]: locTerms,
        },
      });
    });
  }

  // Process titles
  const { terms: titleTerms, matches: titleMatches } = seperateTermsAndMatches(
    titles || []
  );
  if (titleTerms.length) {
    matchAgainstMap.titles.forEach((field) => {
      bool.should.push({
        terms: {
          [`${field}.keyword`]: titleTerms,
        },
      });
    });
  }

  // Process departments
  const { terms: deptTerms, matches: deptMatches } = seperateTermsAndMatches(
    departments || []
  );
  if (deptTerms.length) {
    matchAgainstMap.departments.forEach((field) => {
      bool.should.push({
        terms: {
          [`${field}.keyword`]: deptTerms,
        },
      });
    });
  }

  // Process industries
  const { terms: indTerms, matches: indMatches } = seperateTermsAndMatches(
    industries || []
  );
  if (indTerms.length) {
    matchAgainstMap.industries.forEach((field) => {
      bool.should.push({
        terms: {
          [`${field}.keyword`]: indTerms,
        },
      });
    });
  }

  // Process technologies
  const { terms: techTerms, matches: techMatches } = seperateTermsAndMatches(
    technologies || []
  );
  if (techTerms.length) {
    matchAgainstMap.technologies.forEach((field) => {
      bool.should.push({
        terms: {
          [`${field}.keyword`]: techTerms,
        },
      });
    });
  }

  // Process company_domains
  const { terms: domainTerms, matches: domainMatches } =
    seperateTermsAndMatches(company_domains || []);
  if (domainTerms.length) {
    matchAgainstMap.company_domains.forEach((field) => {
      bool.should.push({
        terms: {
          [`${field}.keyword`]: domainTerms,
        },
      });
    });
  }

  const { terms: keywordTerms, matches: keywordsMatches } =
    seperateTermsAndMatches(keywords || []);
  if (keywordTerms.length) {
    matchAgainstMap.keywords.forEach((field) => {
      bool.should.push({
        terms: {
          [`${field}.keyword`]: keywordTerms,
        },
      });
    });
  }

  // const { terms: employeeCountTerms, matches: employeeCountMatches } = seperateTermsAndMatches(employee_count || []);
  // if (employeeCountTerms.length) {
  //   matchAgainstMap.employee_count.forEach((field) => {
  //     bool.should.push({
  //       terms: {
  //         [`${field}.keyword`]: employeeCountTerms,
  //       },
  //     });
  //   });
  // }
  if (employee_count && employee_count.length) {
    employee_count.forEach((range) => {
      const [gte, lte] = range.split(",").map(Number); // Split the range and convert to numbers
      bool.should.push({
        range: {
          "estimated_num_employees": {
            gte,
            lte,
          },
        },
      });
    });
  }

  // // Process employee_count
  // if (employee_count) {
  //   bool.should.push({
  //     match: {
  //       'organization.estimated_num_employees': employee_count,
  //     },
  //   });
  // }

  // Process total_funding
  if (total_funding && total_funding.length) {
    bool.should.push({
      terms: {
        "total_funding": total_funding,
      },
    });
  }

  // Handle matches for locations
  if (locMatches.length) {
    bool.should.push(
      ...locMatches.map((location) => {
        const locParts = location.split(",").map((part) => part.trim());
        const must = [];

        locParts.forEach((part) => {
          const countrySynonym = COUNTRY_SYNONYMS.find((country) =>
            country.synonyms.includes(part)
          );
          if (countrySynonym) {
            // Expand to search ALL country synonyms (e.g., "US", "USA", "United States")
            // using exact match to avoid false positives
            must.push({
              bool: {
                should: countrySynonym.synonyms.map((synonym) => ({
                  term: {
                    "country.keyword": synonym,
                  },
                })),
                minimum_should_match: 1,
              },
            });
          } else {
            must.push({
              multi_match: {
                query: part,
                type: "phrase",
                fields: matchAgainstMap.locations,
              },
            });
          }
        });

        return {
          bool: {
            must,
          },
        };
      })
    );
  }

  // Handle matches for titles
  if (titleMatches.length) {
    bool.should.push(
      ...titleMatches.map((title) => {
        return {
          multi_match: {
            query: title,
            type: "phrase",
            fields: matchAgainstMap.titles,
          },
        };
      })
    );
  }

  if (deptMatches.length) {
    bool.should.push(
      ...deptMatches.map((department) => {
        return {
          multi_match: {
            query: department,
            type: "phrase",
            fields: matchAgainstMap.departments,
          },
        };
      })
    );
  }

  if (indMatches.length) {
    bool.should.push(
      ...indMatches.map((industrie) => {
        return {
          multi_match: {
            query: industrie,
            type: "phrase",
            fields: matchAgainstMap.industries,
          },
        };
      })
    );
  }

  if (techMatches.length) {
    bool.should.push(
      ...techMatches.map((technologie) => {
        return {
          multi_match: {
            query: technologie,
            type: "phrase",
            fields: matchAgainstMap.technologies,
          },
        };
      })
    );
  }

  if (keywordsMatches.length) {
    bool.should.push(
      ...keywordsMatches.map((keyword) => {
        return {
          multi_match: {
            query: keyword,
            type: "phrase",
            fields: matchAgainstMap.keywords,
          },
        };
      })
    );
  }

  // employeeCountMatches
  // console.log('keywordsMatches', keywordsMatches)
  // if (employeeCountMatches.length) {
  //   bool.should.push(
  //     ...employeeCountMatches.map((employee) => {
  //       return {
  //         multi_match: {
  //           query: employee,
  //           type: 'phrase',
  //           fields: matchAgainstMap.employee_count,
  //         },
  //       };
  //     }),
  //   );
  // }

  // domainMatches   company_domains

  if (domainMatches.length) {
    bool.should.push(
      ...domainMatches.map((company_domain) => {
        return {
          multi_match: {
            query: company_domain,
            type: "phrase",
            fields: matchAgainstMap.company_domains,
          },
        };
      })
    );
  }
  const baseQueries = [
    {
      term: {
        "company_ref": "person"
      }
    },
    {
      exists: {
        field: "email"
      }
    }
  ];
if (phone_exists === true) {
  baseQueries.push({
    exists: { field: "phone_numbers" }
  });
} else if (phone_exists === false) {
  baseQueries.push({
    bool: {
      must_not: [
        { exists: { field: "phone_numbers" } }
      ]
    }
  });
}

if (isKnown && isKnown.type) {
  const fieldsToCheck = [];
  
  const options = isKnown.options && isKnown.options.length > 0 
    ? isKnown.options 
    : ['linkedin', 'phone', 'email'];
  
  if (options.includes('linkedin')) {
    fieldsToCheck.push('linkedin_url');
  }
  if (options.includes('phone')) {
    fieldsToCheck.push('phone_numbers');
  }
  if (options.includes('email')) {
    fieldsToCheck.push('email');
  }
  
  if (isKnown.type === 'known') {
    fieldsToCheck.forEach(field => {
      baseQueries.push({
        exists: { field }
      });
    });
  } else if (isKnown.type === 'unknown') {
    baseQueries.push({
      bool: {
        must_not: fieldsToCheck.map(field => ({
          exists: { field }
        }))
      }
    });
  }
}


  const mustQueries = [
    ...baseQueries,
    ...(companyNameQueries ? [companyNameQueries] : []),
    ...(linkedInUrlQueries ? [linkedInUrlQueries] : []),
    ...(mustLanguagesCombinedQuery ? [mustLanguagesCombinedQuery] : []),
    ...shouldQueries
  ];

  const getMustNotQueries = () => {
    const mustNotQueries = [];

    // Add location exclusions (person-level)
    if (personExcludeLocationQueries.length) {
      mustNotQueries.push(...personExcludeLocationQueries);
    }

    // Add city exclusions (person-level)
    if (personExcludeCityQueries.length) {
      mustNotQueries.push(...personExcludeCityQueries);
    }

    // Add state exclusions (person-level)
    if (personExcludeStateQueries.length) {
      mustNotQueries.push(...personExcludeStateQueries);
    }

    // Add title exclusions (person-level)
    if (excludeTitleQueries.length) {
      mustNotQueries.push({
        bool: {
          should: excludeTitleQueries,
          minimum_should_match: 1
        }
      });
    }

    // Add LinkedIn exclusions (person-level)
    if (excludeLinkedInQueries.length) {
      mustNotQueries.push({
        bool: {
          should: excludeLinkedInQueries,
          minimum_should_match: 1
        }
      });
    }

    // Add general search exclusions (person-level)
    if (generalExcludeQueries.length) {
      mustNotQueries.push({
        bool: {
          should: generalExcludeQueries,
          minimum_should_match: 1
        }
      });
    }

    // Add location exclusions (company-level)
    if (excludeLocationQueries.length) {
      mustNotQueries.push({
        has_parent: {
          parent_type: "company",
          query: {
            bool: {
              should: excludeLocationQueries,
              minimum_should_match: 1
            }
          },
          score: true
        }
      });
    }

    if (excludeCityQueries.length) {
      mustNotQueries.push({
        has_parent: {
          parent_type: "company",
          query: {
            bool: {
              should: excludeCityQueries,
              minimum_should_match: 1
            }
          },
          score: true
        }
      });
    }

    if (excludeStateQueries.length) {
      mustNotQueries.push({
        has_parent: {
          parent_type: "company",
          query: {
            bool: {
              should: excludeStateQueries,
              minimum_should_match: 1
            }
          },
          score: true
        }
      });
    }
    // Add industry exclusions (company-level)
    if (excludeIndustryQueries.length) {
      mustNotQueries.push({
        has_parent: {
          parent_type: "company",
          query: {
            bool: {
              should: excludeIndustryQueries,
              minimum_should_match: 1
            }
          },
          score: true
        }
      });
    }

    // Add domain exclusions (company-level)
    if (excludeDomainQueries.length) {
      mustNotQueries.push({
        has_parent: {
          parent_type: "company",
          query: {
            bool: {
              should: excludeDomainQueries,
              minimum_should_match: 1
            }
          }
        }
      });
    }

    // Add keyword exclusions (person-level)
    if (excludeKeywordQuery.length) {
      mustNotQueries.push({
        bool: {
          should: excludeKeywordQuery,
          minimum_should_match: 1
        }
      });
    }

    // Add company keyword exclusions (company-level)
    if (excludeCompanyKeywordsQueries.length) {
      mustNotQueries.push({
        has_parent: {
          parent_type: "company",
          query: {
            bool: {
              should: excludeCompanyKeywordsQueries,
              minimum_should_match: 1
            }
          }
        }
      });
    }
  
    // Add Company LinkedIn exclusions (company-level)
    if (excludeCompanyLinkedInQueries.length) {
      mustNotQueries.push({
        has_parent: {
          parent_type: "company",
          query: {
            bool: {
              should: excludeCompanyLinkedInQueries,
              minimum_should_match: 1
            }
          }
        }
      });
    }

    return mustNotQueries;
  };

  let queryBody = null;

  try {
    // const batchSize =
    //   (end - start > 9999) ? 100 :
    //     (end - start > 999 && end - start < 9999) ? 100 :
    //       (end - start > 99 && end - start < 999) ? 100 : end - start;
    let batchSize;

    if (remainingCount && remainingCount < 100) {
      batchSize = remainingCount;
    } else if (end - start > 9999) {
      batchSize = 100;
    } else if (end - start > 999 && end - start < 9999) {
      batchSize = 100;
    } else {
      batchSize = 100;
    }

    //console.log('batchSize', batchSize);

    let response;
    const excludeSources = {
      excludes: [
        "personal_emails",
        // "intent"
      ]
    };
    const sourceField = intentScores || intentTopic ? excludeSources : undefined;
    const mustNotQueries = getMustNotQueries();

    const fetchCompanyDetails = async (companyIds, apiKey, url, intentScores) => {
      try {
        // console.log('Fetching companies for IDs:', companyIds);

        if (!companyIds?.length) {
          // console.log('No company IDs to fetch');
          return {};
        }

        // Base query structure
        const query = {
          query: {
            bool: {
              must: [
                {
                  ids: {
                    values: companyIds
                  }
                }
              ]
            }
          },
          size: companyIds.length
        };

        // If searching for intent topics, include nested intent query and exclude intent from main _source
        if (intentTopic?.length) {
          query._source = {
            excludes: ["intent"]
          };

          query.query.bool.must.push({
            nested: {
              path: "intent",
              query: {
                bool: {
                  must: [
                    {
                      terms: {
                        "intent.topic.keyword": intentTopic
                      }
                    }
                  ]
                }
              },
              inner_hits: {
                _source: true,
                size: 100
              }
            }
          });
        } else {
          // If not searching for intent, exclude all intent data
          query._source = {
            excludes: ["intent"]
          };
        }

        // console.log('Company fetch query:', JSON.stringify(query, null, 2));

        const response = await axios.post(
          `${url}/companies_and_people_merged/_search`,
          query,
          {
            headers: {
              "Content-Type": "application/json",
              Authorization: `ApiKey ${apiKey}`
            }
          }
        );
        // console.log('Company fetch response hits:', response.data.hits.total.value);

        // Map of company ID to company details
        const companyMap = {};
        response.data.hits.hits.forEach(hit => {
          const company = { ...hit._source };

          // Process intent data only if intent topic is searched
          if (intentTopic?.length && hit.inner_hits?.intent?.hits?.hits) {
            let processedIntents = hit.inner_hits.intent.hits.hits.map(intentHit => {
              const { composite_score } = intentHit._source;

              const strengthRange = {
                high: [76, 100],
                medium: [63, 75],
                low: [0, 62]
              };

              for (const [strength, range] of Object.entries(strengthRange)) {
                if (composite_score >= range[0] && composite_score <= range[1]) {
                  intentHit._source.strength = strength;
                  break;
                }
              }

              return intentHit._source;
            });
            // Filter by intentScores if provided
            if (intentScores?.length > 0) {
              processedIntents = processedIntents.filter(intent => 
                intentScores.map(score => score.toLowerCase()).includes(intent.strength)
              );
            }

            company.intent = processedIntents;
          }

          companyMap[hit._id] = company;
        });

        // console.log('Found companies:', Object.keys(companyMap).length);
        return companyMap;
      } catch (error) {
        console.error("Error fetching company details:", error.response?.data || error.message);
        return {};
      }
    };

    const processResults = async (hits, apiKey, url) => {
      try {
        // Extract company IDs
        const companyIds = [...new Set(
          hits
            .map(hit => hit._source?.company_ref?.parent)
            .filter(id => id && id.length > 0)
        )];

        // console.log('Found unique company IDs:', companyIds.length);

        // Fetch company details for all IDs at once
        const companyMap = await fetchCompanyDetails(companyIds, apiKey, url, intentScores);

        // Process intent data and combine with company details
        return hits.map(hit => {
          const person = hit._source;
          const companyId = person?.company_ref?.parent;

          // Get base organization data
          const organization = companyId && companyMap[companyId] ? companyMap[companyId] : {
            _debug: {
              companyId,
              found: false,
              reason: !companyId ? 'no_company_id' : 'company_not_found'
            }
          };

          // Process intent data if it exists in inner_hits
          if (hit.inner_hits?.['intent']?.hits?.hits) {
            organization.intent = hit.inner_hits['intent'].hits.hits.map((intentHit) => {
              const { composite_score } = intentHit._source;

              // Define strength ranges
              const strengthRange = {
                high: [76, 100],
                medium: [63, 75],
                low: [0, 62]
              };

              // Determine strength based on composite score
              for (const [strength, range] of Object.entries(strengthRange)) {
                if (composite_score >= range[0] && composite_score <= range[1]) {
                  intentHit._source.strength = strength;
                  break;
                }
              }

              return intentHit._source;
            });
          }

          return {
            ...person,
            organization
          };
        });
      } catch (error) {
        console.error('Error processing results:', error);
        // Return original data without organizations in case of error
        return hits.map(hit => ({
          ...hit._source,
          organization: {
            _debug: {
              error: true,
              message: error.message
            }
          }
        }));
      }
    };
    const from = typeof startFrom !== 'undefined' ? startFrom - 1 : 0;
    const per_page = typeof filteredParams.per_page !== 'undefined' ? filteredParams.per_page : 100;

    let searchAfterValue = null;
    const sortConfig = [
      { "q_score": { "order": "desc", "unmapped_type": "float", "missing": "_last" } },
      { "id.keyword": { "order": "asc", "missing": "_last" } }
    ];
    const commonQueryParts = {
      _source: sourceField,
      query: {
        bool: {
          must: mustQueries,
          ...(mustNotQueries.length > 0 && { must_not: mustNotQueries }),
        }
      },
      sort: sortConfig
    };

    queryBody = (start >= 1 || end >= 1)
      ? {
        ...commonQueryParts,
        size: batchSize,
        fields: ["createdAt"],
        ...(search_after?.length > 0 && { search_after }),
      }
      : {
        ...commonQueryParts,
        from,
        size: per_page,
        track_total_hits: true,
        ...(newTab && search_after?.length > 0 && { search_after }),
      };

    // console.log('queryBody', JSON.stringify(queryBody, null, 2), start, end);

    const weeklyTimestamp = getWeeklyTimestamp();
    const cacheKey = `${stringify({ queryBody })}:${weeklyTimestamp}:people`;

    const enableFieldDataAccess = async () => {
      try {
        const validUrl = `${url}/_cluster/settings`.trim();
        await axios.put(
          validUrl,
          {
            persistent: {
              "indices.id_field_data.enabled": true,
            },
          },
          {
            headers: {
              "Content-Type": "application/json",
              Authorization: `ApiKey ${apiKey}`,
            },
          }
        );
      } catch (error) {
        console.error("Error enabling fielddata access:", error.message);
        if (error.response?.data) {
          console.error("Error details:", error.response.data);
        }
        throw error;
      }
    };
    try {
      if (start >= 1 || end >= 1) {
        await enableFieldDataAccess();
      }

      const cachedData = await redisClient.get(cacheKey);
      if (cachedData && !bypassCache) {
        // console.log('♻️ Using cached data.');
        response = parse(cachedData).data;
      } else {
        // console.log('🌐 Fetching data from Elasticsearch...');
        const config = {
          method: 'post',
          maxBodyLength: Infinity,
          url: `${url}/companies_and_people_merged/_search`,
          headers: {
            'Content-Type': 'application/json',
            'Cache-Control': 'no-cache',
            Authorization: `ApiKey ${apiKey}`,
          },
          data: JSON.stringify(queryBody),
        };
        // console.log("calling central database............");
        //console.log('📤 Elasticsearch Query:', JSON.stringify(queryBody, null, 2));
        response = await axios(config);
        // console.log("response received from central database............");
        // console.log('📥 Elasticsearch Full Response:', JSON.stringify(response?.data, null, 2));
        await redisClient.set(cacheKey, stringify({ data: response }), 'EX', 1209600);
        // console.log("key has been set in redis....")
      }
    } catch (error) {
      console.error('❌ Error fetching data:', error.response.data);
      throw error;
    }
    const totalRecords = response?.data?.hits?.total?.value;
    let allResults = [];
    if (start >= 1 || end >= 1) {
      const hits = response?.data?.hits?.hits || [];
      // allResults = hits.map(hit => hit._source);
      allResults = await processResults(hits, apiKey, url);

      // if (hits.length > 0) {
      //   const lastHit = hits[hits.length - 1];

      //   // 📌 Debug Last Hit
      //   console.log('--------------------------------------------------------------------------------------')
      //   // console.log('📌 Last Hit:', JSON.stringify(lastHit, null, 2));

      //   // ✅ Fallback Logic for consistent multi-value search_after
      //   if (lastHit.sort?.length === 2) {
      //     // If sort array exists with 2 values, use it directly
      //     searchAfterValue = lastHit.sort;
      //   } else if (lastHit._source?.createdAt && lastHit._id) {
      //     // Fallback: Construct search_after using createdAt and _id
      //     searchAfterValue = [lastHit._source.createdAt, lastHit._id];
      //   } else if (lastHit._id) {
      //     // Edge case: Only _id exists, still return as an array
      //     searchAfterValue = [null, lastHit._id]; // Keep consistent array format
      //   } else {
      //     console.warn('⚠️ Missing fields for search_after:', lastHit);
      //     searchAfterValue = null; // Explicitly set to null if data is incomplete
      //   }

      //   console.log('🔑 New search_after:', searchAfterValue);
      // }


      // if (JSON.stringify(searchAfterValue) === JSON.stringify(previousSearchAfter)) {
      //   console.warn('⚠️ Same search_after detected. Stopping to prevent infinite loop.');
      //   return {
      //     records: allResults,
      //     totalRecords,
      //     currentPage: from,
      //     per_page,
      //   };
      // }

      if (hits.length > 0) {
        const lastHit = hits[hits.length - 1];

        // console.log('📌 Last Hit:', JSON.stringify(lastHit, null, 2));

        if (lastHit.sort?.length === 2) {
          searchAfterValue = lastHit.sort;
        } else if (lastHit._source?.createdAt && lastHit._id) {
          searchAfterValue = [lastHit._source.createdAt, lastHit._id];
        } else if (lastHit._id) {
          searchAfterValue = [null, lastHit._id];
        } else {
          console.warn('⚠️ Missing fields for search_after:', lastHit);
          searchAfterValue = null;
        }

        // console.log('🔑 New search_after:', searchAfterValue);

        // ✅ Save the updated search_after to the database
        if (searchAfterValue) {
          // console.log('💾 Saving updated search_after in LeadSaved...', batchId);
          await LeadSaved.updateOne(
            { batchId },
            { $set: { search_after: searchAfterValue } }
          );
          // console.log('✅ search_after updated in LeadSaved:', searchAfterValue);
        }

        // ✅ Fetch the latest saved search_after
        const updatedSavedObj = await LeadSaved.findOne({ batchId });
        const previousSearchAfter = updatedSavedObj?.search_after || null;

        // console.log('📊 Previous search_after:', previousSearchAfter);
        // console.log('🔑 New search_after:', searchAfterValue);

        // ✅ Check for duplicate search_after to prevent loops
        if (JSON.stringify(searchAfterValue) === JSON.stringify(previousSearchAfter)) {
          console.warn('⚠️ Same search_after detected. Stopping to prevent infinite loop.');
          return {
            records: allResults,
            totalRecords,
            currentPage: from,
            per_page,
            queryBody
          };
        }
      }
    } else {
        const hits = response.data.hits.hits || [];
        
        if (search_after && !newTab) {
          allResults = hits.map(hit => hit._source);
        } else {
          allResults = await processResults(hits, apiKey, url);
        }

        // 🔧 NEW: Handle search_after for newTab case
        if (newTab && hits.length > 0) {
          const lastHit = hits[hits.length - 1];
          
          
          if (lastHit.sort?.length === 2) {
            searchAfterValue = lastHit.sort;
          } else if (lastHit._source?.createdAt && lastHit._id) {
            searchAfterValue = [lastHit._source.createdAt, lastHit._id];
          } else if (lastHit._id) {
            searchAfterValue = [null, lastHit._id];
          } else {
            console.warn('⚠️ Missing fields for search_after in newTab:', lastHit);
            searchAfterValue = null;
          }
        }
    }

    allResults = prioritizeExactMatches(
      allResults,
      (person) => getPersonExactMatchScore(person, filteredParams)
    );

    //console.log('✅ Records fetched:', allResults.length);
    return {
      records: allResults,
      totalRecords,
      search_after: searchAfterValue, // ✅ Returning the search_after
      currentPage: from,
      per_page,
      queryBody
    };
  } catch (error) {
    console.error("❌ Final error:", error.message);
    return {
      records: [],
      totalRecords: 0,
      currentPage: from,
      per_page,
      queryBody
    };
  }
}

// ==========================================
// FETCH SUGGESTIONS FUNCTION
// ==========================================
export async function fetchSuggestions({ query, type, limit = 10, parentCountry = null, alignment }) {
  const apiKey = process.env.ELASTIC_SEARCH_API_KEY;
  const url = process.env.ELASTIC_SEARCH_URL;

  if (type === 'location') {
    return getLocationSuggestions({ query, limit, apiKey, url, alignment });
  }
  if (type === 'dependent-location') {
    return getDependentLocationSuggestions({ parentCountry, limit, apiKey, url, alignment });
  }
  if (type === 'industry') {
    return getIndustrySuggestions({ query, limit, apiKey, url, alignment });
  }

  return [];
}


// ==========================================
// LOCATION SUGGESTIONS
// ==========================================
async function getLocationSuggestions({ query, limit, apiKey, url, alignment }) {
  try {
    const must = [];
    if (alignment) {
      must.push({ term: { "company_ref": alignment } });
    }

    const elasticQuery = {
      size: 0, // only aggregations, not documents
      query: {
        bool: {
          must,
          should: [
            {
              prefix: {
                "country.keyword": {
                  value: query,
                  case_insensitive: true,
                },
              },
            },
            {
              multi_match: {
                query,
                fields: ["country", "state", "city"],
                type: "phrase_prefix",
                max_expansions: 50,
              },
            },
          ],
          minimum_should_match: 1,
        },
      },
      aggs: {
        locations: {
          filter: {
            multi_match: {
              query: query,
              fields: ["country", "state", "city"], 
              type: "phrase_prefix",
              max_expansions: 50,
            },
          },
          aggs: {
            // Separate aggregations for each field type
            countries: {
              terms: {
                field: "country.keyword",
                size: Math.ceil(limit / 3),
                order: { _count: "desc" },
              },
            },
            states: {
              terms: {
                field: "state.keyword", 
                size: Math.ceil(limit / 3),
                order: { _count: "desc" },
              },
            },
            cities: {
              terms: {
                field: "city.keyword",
                size: Math.ceil(limit / 3),
                order: { _count: "desc" },
              },
            },
          },
        },
      },
    };

  const response = await axios.post(
    `${url}/companies_and_people_merged/_search`,
    elasticQuery,
    {
      headers: {
        "Content-Type": "application/json",
        Authorization: `ApiKey ${apiKey}`,
      },
      timeout: 10000,
    }
  );

  const aggs = response.data?.aggregations?.locations;

  const suggestions = [];

  const addBuckets = (buckets, type) => {
    for (const b of buckets || []) {
      if (!b?.key) continue;
      suggestions.push({ value: b.key, count: b.doc_count || 0, type });
    }
  };

  addBuckets(aggs?.countries?.buckets, "country");
  addBuckets(aggs?.states?.buckets, "state");
  addBuckets(aggs?.cities?.buckets, "city");

  // Deduplicate by (type + value) — NOT only by value
  const seen = new Set();
  const unique = [];
  for (const s of suggestions) {
    const k = `${s.type}||${s.value}`;
    if (seen.has(k)) continue;
    seen.add(k);
    unique.push(s);
  }

  return unique.sort((a, b) => b.count - a.count).slice(0, limit);
} catch (error) {
  console.error("Location suggestion error:", error.response?.data || error.message);
  return [];
}


}

// ==========================================
// DEPENDENT LOCATION SUGGESTIONS
// ==========================================
async function getDependentLocationSuggestions({ parentCountry, limit, apiKey, url, alignment }) {
  try {
    if (!parentCountry || parentCountry.trim() === '') {
      console.warn('No parent country provided');
      return [];
    }

    const isRegion = !!REGION_TO_COUNTRIES[parentCountry];

    if (isRegion) {
      const countries = REGION_TO_COUNTRIES[parentCountry];

      const elasticQueryForCountries = {
        size: 0,
        query: {
          bool: {
            must: [
              { term: { "company_ref": alignment } },
              {
                terms: {
                  "country.keyword": countries
                }
              }
            ]
          }
        },
        aggs: {
          countries: {
            terms: {
              field: "country.keyword",
              size: limit * 3,
              order: { _count: "desc" },
              min_doc_count: 1
            }
          }
        }
      };

      const response = await axios.post(
        `${url}/companies_and_people_merged/_search`,
        elasticQueryForCountries,
        {
          headers: {
            "Content-Type": "application/json",
            Authorization: `ApiKey ${apiKey}`
          }
        }
      );

      const countryBuckets = response.data.aggregations?.countries?.buckets || [];
      const suggestions = countryBuckets
        .filter(b => b.key && countries.includes(b.key))
        .slice(0, limit)
        .map(b => ({ value: b.key, count: b.doc_count, type: 'country', parentRegion: parentCountry }));

      return suggestions;
    }

    const elasticQuery = {
      size: 0,
      query: {
        bool: {
          must: [
            {
              term: {
                "company_ref": "company"
              }
            },
            {
              bool: {
                should: [
                  {
                    term: {
                      "country.keyword": parentCountry
                    }
                  },
                  {
                    match: {
                      "country": {
                        query: parentCountry,
                        operator: "and"
                      }
                    }
                  },
                  {
                    match_phrase: {
                      "country": parentCountry
                    }
                  }
                ],
                minimum_should_match: 1
              }
            }
          ]
        }
      },
      aggs: {
        states: {
          terms: {
            field: "state.keyword",
            size: limit * 2,
            order: { _count: "desc" },
            min_doc_count: 1
          }
        },
        cities: {
          terms: {
            field: "city.keyword",
            size: limit * 2,
            order: { _count: "desc" },
            min_doc_count: 1
          }
        }
      }
    };

    const response = await axios.post(
      `${url}/companies_and_people_merged/_search`,
      elasticQuery,
      {
        headers: {
          "Content-Type": "application/json",
          Authorization: `ApiKey ${apiKey}`
        }
      }
    );

    let suggestions = [];
    
    const states = response.data.aggregations?.states?.buckets || [];
    states.forEach(bucket => {
      if (bucket.key && bucket.key.trim() !== '' && suggestions.length < limit) {
        suggestions.push({
          value: bucket.key,
          count: bucket.doc_count,
          type: 'state',
          parentCountry: parentCountry
        });
      }
    });

    const cities = response.data.aggregations?.cities?.buckets || [];
    const remainingSlots = limit - suggestions.length;
    
    cities.slice(0, remainingSlots).forEach(bucket => {
      if (bucket.key && bucket.key.trim() !== '') {
        suggestions.push({
          value: bucket.key,
          count: bucket.doc_count,
          type: 'city',
          parentCountry: parentCountry
        });
      }
    });

    const seen = new Set();
    const uniqueSuggestions = suggestions
      .filter(suggestion => {
        const key = suggestion.value.toLowerCase();
        if (seen.has(key)) {
          return false;
        }
        seen.add(key);
        return true;
      })
      .sort((a, b) => {
        if (a.type !== b.type) {
          return a.type === 'state' ? -1 : 1;
        }
        return b.count - a.count;
      })
      .slice(0, limit);

    return uniqueSuggestions;

  } catch (error) {
    console.error('Error fetching dependent location suggestions:', {
      parentCountry,
      error: error.message,
      response: error.response?.data
    });
    return [];
  }
}

// ==========================================
// INDUSTRY SUGGESTIONS
// ==========================================
async function getIndustrySuggestions({ query, limit, apiKey, url, alignment }) {
  try {
    const q = (query || "").trim();
    const qLower = q.toLowerCase();

    const must = [];
    if (alignment) {
      must.push({ term: { "company_ref": "company" } });
    }

    const elasticQuery = {
      size: 0,
      track_total_hits: false,
      query: {
        bool: {
          must,
          should: [
            {
              match_phrase_prefix: {
                industry: {
                  query: q,
                  max_expansions: 50,
                },
              },
            },
            {
              match_phrase_prefix: {
                industry_tag_id: {
                  query: q,
                  max_expansions: 50,
                },
              },
            },
          ],
          minimum_should_match: 1,
        },
      },
      aggs: {
        industries: {
          filter: {
            bool: {
              should: [
                {
                  match_phrase_prefix: {
                    industry: {
                      query: q,
                      max_expansions: 50,
                    },
                  },
                },
                {
                  match_phrase_prefix: {
                    industry_tag_id: {
                      query: q,
                      max_expansions: 50,
                    },
                  },
                },
              ],
              minimum_should_match: 1,
            },
          },
          aggs: {
            industry_names: {
              terms: {
                field: "industry.keyword",
                size: limit,
                order: { _count: "desc" },
              },
            },
            industry_tags: {
              terms: {
                field: "industry_tag_id.keyword", 
                size: limit,
                order: { _count: "desc" },
              },
            },
          },
        },
      },
    };

    const response = await axios.post(
      `${url}/companies_and_people_merged/_search`,
      elasticQuery,
      {
        headers: {
          "Content-Type": "application/json",
          Authorization: `ApiKey ${apiKey}`,
        },
        timeout: 10000,
      }
    );

    const aggs = response.data?.aggregations?.industries;

    const suggestions = [];

    const nameBuckets = aggs?.industry_names?.buckets || [];
    for (const b of nameBuckets) {
      if (!b?.key) continue;
      suggestions.push({ value: b.key, count: b.doc_count || 0, type: "industry_name" });
    }

    const tagBuckets = aggs?.industry_tags?.buckets || [];
    for (const b of tagBuckets) {
      if (!b?.key) continue;
      suggestions.push({ value: b.key, count: b.doc_count || 0, type: "industry_tag" });
    }

    const seen = new Set();
    const unique = [];
    for (const s of suggestions) {
      const key = s.value;
      if (seen.has(key)) continue;
      seen.add(key);
      unique.push(s);
    }

    unique.sort((a, b) => {
      const aLower = a.value.toLowerCase();
      const bLower = b.value.toLowerCase();

      const aStarts = aLower.startsWith(qLower);
      const bStarts = bLower.startsWith(qLower);

      if (aStarts && !bStarts) return -1;
      if (!aStarts && bStarts) return 1;

      return (b.count || 0) - (a.count || 0);
    });

    return unique.slice(0, limit);
  } catch (error) {
    return [];
  }
}

export async function fetchLeadByIdAndEmail(leadId) {
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  const linkedinRegex = /linkedin\.com\/in\/[\w-]+/;

  const isEmail = emailRegex.test(leadId);
  const isLinkedIn = linkedinRegex.test(leadId);

  const apiKey = process.env.ELASTIC_SEARCH_API_KEY;
  const url = process.env.ELASTIC_SEARCH_URL;

  let queryBody;
  
  if (isEmail) {
    queryBody = {
      query: {
        term: {
          "email.keyword": leadId
        }
      }
    };
  } else if (isLinkedIn) {
    queryBody = {
      query: {
        term: {
          "linkedin_url.keyword": leadId
        }
      }
    };
  } else {
    queryBody = {
      query: {
        term: {
          _id: leadId
        }
      }
    };
  }
  const config = {
    method: "post",
    maxBodyLength: Infinity,
    url: `${url}/companies_and_people_merged/_search`,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-cache",
      Authorization: `ApiKey ${apiKey}`,
    },
    data: JSON.stringify(queryBody),
  };
  try {
    const response = await axios(config);
    const hits = response.data.hits.hits;
    if (hits.length > 0) {
      const person = hits[0]._source;

      // Check for company reference
      const companyId = person?.company_ref?.parent;

      if (companyId) {
        // Fetch company details
        const companyData = await fetchCompanyDetails([companyId], apiKey, url);

        if (companyData && companyData[companyId]) {
          // Combine person and company data
          return {
            ...person,
            organization: companyData[companyId]
          };
        }
      }
      return {
        ...person,
        organization: {
          _debug: {
            companyId,
            found: false,
            reason: !companyId ? 'no_company_id' : 'company_not_found'
          }
        }
      };
    } else {
      return null;
    }
    // waleed
  } catch (error) {
    if (error.response) {
      console.error(
        "Response error:",
        error.response.status,
        error.response.data
      );
    } else if (error.request) {
      console.error("No response received:", error.request);
    } else {
      console.error("Request setup error:", error.message);
    }
    throw error;
  }
}

export async function fetchMultipleLeadsByIdAndEmail(leadIds) {
  const apiKey = process.env.ELASTIC_SEARCH_API_KEY;
  const url = process.env.ELASTIC_SEARCH_URL;

  const idsArray = Array.isArray(leadIds) ? leadIds : [leadIds];
  // Separate email IDs from regular IDs
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  const emailIds = idsArray.filter(id => emailRegex.test(id));
  const regularIds = idsArray.filter(id => !emailRegex.test(id));
  
  // Build a bool query with should clauses for both types
  const queryBody = {
    query: {
      bool: {
        should: [
          // For regular IDs (support both legacy _id and new id.keyword)
          regularIds.length > 0 ? {
            terms: {
              _id: regularIds
            }
          } : null,
          regularIds.length > 0 ? {
            terms: {
              _id: regularIds
            }
          } : null,
          // For email IDs
          emailIds.length > 0 ? {
            terms: {
              "email.keyword": emailIds
            }
          } : null
        ].filter(Boolean) // Remove null entries
      }
    },
    size: idsArray.length // Ensure we get all matching documents
  };
  
  const config = {
    method: "post",
    maxBodyLength: Infinity,
    url: `${url}/companies_and_people_merged/_search`,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-cache",
      Authorization: `ApiKey ${apiKey}`,
    },
    data: JSON.stringify(queryBody),
  };
  
  try {
    const response = await axios(config);
    const hits = response.data.hits.hits;
    
    // Get unique company IDs to fetch in a single request
    const companyIds = hits
      .map(hit => hit._source?.company_ref?.parent)
      .filter(Boolean);
    
    // Fetch all company data in one request if there are company IDs
    const companyData = companyIds.length > 0 
      ? await fetchCompanyDetails(companyIds, apiKey, url) 
      : {};
    
    // Map results back to original IDs
    return hits.map(hit => {
      const person = hit._source;
      const companyId = person?.company_ref?.parent;
      
      if (companyId && companyData[companyId]) {
        return {
          ...person,
          organization: companyData[companyId]
        };
      }
      
      return {
        ...person,
        organization: {
          _debug: {
            companyId,
            found: false,
            reason: !companyId ? 'no_company_id' : 'company_not_found'
          }
        }
      };
    });
  } catch (error) {
    if (error.response) {
      throw new Error(`Response error: ${error.response.status} - ${JSON.stringify(error.response.data)}`);
    } else if (error.request) {
      throw new Error("No response received");
    } else {
      throw new Error(`Request setup error: ${error.message}`);
    }
  }  
}

export async function fetchCompanyDetails(companyIds, apiKey, url) {
  try {
    if (!companyIds?.length) {
      return {};
    }

    // Base query structure
    const query = {
      query: {
        bool: {
          must: [
            {
              ids: {
                values: companyIds
              }
            }
          ]
        }
      },
      size: companyIds.length,
      _source: {
        excludes: ["intent"]
      }
    };

    const response = await axios.post(
      `${url}/companies_and_people_merged/_search`,
      query,
      {
        headers: {
          "Content-Type": "application/json",
          Authorization: `ApiKey ${apiKey}`
        }
      }
    );

    // Map of company ID to company details
    const companyMap = {};
    if (response.data?.hits?.hits) {
      response.data.hits.hits.forEach(hit => {
        companyMap[hit._id] = hit._source;
      });
    }

    return companyMap;
  } catch (error) {
    console.error("Error fetching company details:", error.response?.data || error.message);
    return {};
  }
}


export async function fetchCompanyDataFromCenteralDataBase({ filteredParams, search_after, batchId }) {
  const apiKey = process.env.ELASTIC_SEARCH_API_KEY;
  const url = process.env.ELASTIC_SEARCH_URL;
  // const proxyAgent = getRandomProxy();
  const { startFrom, per_page } = filteredParams;

  const citys = filteredParams?.citys || [];
  const states = filteredParams?.states || [];
  const techstacks = filteredParams?.techstack || [];
  const locations = filteredParams?.locations || [];
  const industries = filteredParams?.industries || [];
  const employee_counts = filteredParams?.employee_count || [];
  const organizationIds = filteredParams?.organizationIds || [];
  const orgName = filteredParams?.orgName || null;
  const founded_year = filteredParams?.founded_year || null;
  const crunchbase_url = filteredParams?.crunchbase_url || null;
  const linkedin_url = filteredParams?.linkedin_url || null;
  const intentScores = filteredParams?.intentScores || [];
  const intentTopic = filteredParams?.intentTopic || [];

  const {
    domainNames = null,
    excludeDomain = null,
    excludeCity = null,
    excludeCountry = null,
    excludeStates = null,
    industryNames = [],
    excludeIndustryNames = [],
    technologies = [],
    annual_revenue = null,
    employees = null,
    company_keywords = null,
    exclude_keywords = null,
    company_linkedin = null,
    exclude_company_linkedin = null,
    isKnown = null
  } = filteredParams || {};

  const from = search_after ? undefined : (startFrom - 1) * per_page;
  const locationQueries = locations.flatMap((location) => {
    const countrySynonym = COUNTRY_SYNONYMS.find((country) =>
      country.synonyms.includes(location)
    );
    if (countrySynonym) {
      // Expand to search ALL country synonyms with exact match
      return {
        bool: {
          should: countrySynonym.synonyms.map((synonym) => ({
            term: {
              "country.keyword": synonym,
            },
          })),
          minimum_should_match: 1,
        },
      };
    } else {
      return {
        multi_match: {
          query: location,
          fields: ["country", "state", "city"],
          type: "cross_fields",
          operator: "and",
        },
      };
    }
  });

  const cityQueries = citys.map((location) => ({
    match: { "raw_address": location },
  }));

  const stateQueries = states.map((location) => ({
    match: { "raw_address": location },
  }));

  const techstacksQueries = techstacks.map((techstacks) => ({
    match: { technology_names: sanitizeStringReverse(techstacks) },
  }));

  const industryQueries = industries.map((industry) => ({
    term: { "industry.keyword": sanitizeString(industry) },
  }));

  const orgNameQueries = orgName
    ? [
      {
        multi_match: {
          query: orgName,
          fields: ["name"],
          type: "phrase",
        },
      },
    ]
    : null;

  const orgFoundedYearQueries = founded_year
    ? { match: { "founded_year": { query: founded_year, operator: "and" } } }
    : null;
  const orgFoundedCrunchbaseUrl = crunchbase_url
    ? { match: { "crunchbase_url": { query: crunchbase_url, operator: "and" } } }
    : null;
  const orgFoundedlinkedin_url = linkedin_url
    ? { match: { "linkedin_url": { query: linkedin_url, operator: "and" } } }
    : null;
  const rangeQueries = (employee_counts || []).map((employeeRange) => {
    const [min, max] = employeeRange.split(",").map(Number);
    return {
      range: {
        "estimated_num_employees": {
          gte: min,
          lte: max,
        },
      },
    };
  });

  const low = Array.from({ length: 35 }, (v, i) => i + 1);        // Low: 1 to 35
  const medium = Array.from({ length: 30 }, (v, i) => i + 36);     // Medium: 36 to 65
  const high = Array.from({ length: 35 }, (v, i) => i + 66);       // High: 66 to 100

  let mergedScores = [];

  // Checking for "Low"
  if (intentScores?.includes("Low")) {
    mergedScores = mergedScores.concat(low);
  }

  // Checking for "Medium" (corrected spelling)
  if (intentScores?.includes("Medium")) {
    mergedScores = mergedScores.concat(medium);
  }

  // Checking for "High"
  if (intentScores?.includes("High")) {
    mergedScores = mergedScores.concat(high);
  }

  // Remove duplicates and sort in ascending order
  mergedScores = [...new Set(mergedScores)].sort((a, b) => a - b);

  // const rangeQueries = employee_counts.map((employee_count) => {
  //   const [min, max] = employee_count.split(",").map(Number);
  //   return {
  //     bool: {
  //       should: [
  //         { match: { num_employees_min: min } },
  //         { match: { num_employees_max: max } },
  //       ],
  //     },
  //   };
  // });

  const intentTopicQueries = (intentTopic || []).map((intentTopic) => ({
    nested: {
      path: "intent",
      query: {
        term: {
          "intent.topic": intentTopic,
        },
      },
    },
  }));

  const intentScoreQueries = (mergedScores || []).map((mergedScores) => ({
    nested: {
      path: "intent",
      query: {
        term: {
          "intent.composite_score": mergedScores,
        },
      },
    },
  }));

  const organizatioIdsQueries = organizationIds.map((organizationId) => ({
    match: { company_id: organizationId },
  }));

  // domain query
  const domainQueries = (domainNames || []).map((domain) => ({
    match_phrase: domain.includes('.') || domain.startsWith('www.')
      ? { "primary_domain": domain }
      : { "name": domain },
  }))

  const excludeDomainQueries = (excludeDomain || []).map((domain) => ({
    match_phrase: domain.includes('.') || domain.startsWith('www.')
      ? { "primary_domain": domain }
      : { "name": domain },
  }))

  // industry name queries
  const industryNameQueries = industryNames.map((industry) => ({
    multi_match: {
      query: industry,
      type: "phrase",
      fields: ["industries"],
    }
  }));

  const excludeIndustryNameQueries = excludeIndustryNames.map((industry) => ({
    multi_match: {
      query: industry,
      type: "phrase",
      fields: ["industries"],
    }
  }));

  // technology queries
  const technologyQueries = technologies.map((tech) => ({
    match: { technology_names: sanitizeStringReverse(tech) },
  }));

  // revenue queries
  const annualRevenueRangeQuery =
    annual_revenue?.length === 2
      ? {
        bool: {
          should: [
            {
              range: {
                "annual_revenue": {
                  gte: annual_revenue[0],
                  lte: annual_revenue[1]
                }
              }
            },
            {
              range: {
                "total_funding": {
                  gte: annual_revenue[0],
                  lte: annual_revenue[1]
                }
              }
            },
          ],
          minimum_should_match: 1
        }
      }
      : null

  // employee count queries
  const employeeCountQueries = (employees || []).map((employeeRange) => {
    const [min, max] = employeeRange.split(",").map(Number);
    return {
      range: {
        "estimated_num_employees": {
          gte: min,
          lte: max,
        },
      },
    };
  });

  // company keywords
  const companyKeywords = (company_keywords || []).map((keyword) => ({
    multi_match: {
      query: keyword,
      type: "phrase",
      fields: ["name", "description", "short_description", "seo_description", "keywords", "technology_names"],
    },
  }));

  const excludeKeywordQuery = (exclude_keywords || []).map((keyword) => ({
    multi_match: {
      query: keyword,
      type: "phrase",
      fields: ["name", "description", "short_description", "seo_description", "keywords", "technology_names"],
    },
  }))

  const companyLinkedInQueries = company_linkedin && company_linkedin.length > 0
    ? {
        bool: {
          should: company_linkedin.flatMap(url => {
            const variants = createLinkedInVariants(url);
            return variants.map(variant => ({
              term: {
                "linkedin_url.keyword": variant
              }
            }));
          }),
          minimum_should_match: 1
        }
      }
    : null;

  const excludeCompanyLinkedInQueries = (exclude_company_linkedin || []).flatMap(url => {
    const variants = createLinkedInVariants(url);
    return variants.map(variant => ({
      term: {
        "linkedin_url.keyword": variant
      }
    }));
  });

  const excludeLocationQueries = (excludeCountry || []).map((location) => ({
    bool: {
      should: [
        {
          multi_match: {
            query: location,
            fields: [
              "raw_address",
              "country",
              "state",
              "city",
            ],
            type: "phrase",
          }
        }
      ],
      minimum_should_match: 1
    }
  }));

  const excludeCityQueries = (excludeCity || []).map((city) => ({
    bool: {
      should: [
        {
          match_phrase: {
            "raw_address": city
          }
        }
      ],
      minimum_should_match: 1
    }
  }));

  const excludeStateQueries = (excludeStates || []).map((state) => ({
    bool: {
      should: [
        {
          match_phrase: {
            "raw_address": state
          }
        }
      ],
      minimum_should_match: 1
    }
  }));

  const shouldQueries = [
    {
      term: {
        "company_ref": "company"
      }
    },
    ...(locationQueries.length > 0
      ? [{ bool: { should: locationQueries, minimum_should_match: 1 } }]
      : []),
    ...(cityQueries.length > 0
      ? [{ bool: { should: cityQueries } }]
      : []),
    ...(stateQueries.length > 0
      ? [{ bool: { should: stateQueries } }]
      : []),
    ...(techstacksQueries.length > 0
      ? [{ bool: { should: techstacksQueries } }]
      : []),
    ...(industryQueries.length > 0
      ? [{ bool: { should: industryQueries } }]
      : []),
    // ...(rangeQueries.length > 0 ? [{ bool: { should: rangeQueries } }] : []),
    ...(organizatioIdsQueries.length > 0
      ? [{ bool: { should: organizatioIdsQueries } }]
      : []),
    ...(intentTopicQueries.length > 0
      ? [{ bool: { should: intentTopicQueries, minimum_should_match: 1 } }]
      : []),
    ...(intentScoreQueries.length > 0
      ? [{ bool: { should: intentScoreQueries } }]
      : []),
    ...(orgNameQueries ? [{ bool: { should: orgNameQueries, minimum_should_match: 1 } }] : []),
    ...(orgFoundedYearQueries ? [orgFoundedYearQueries] : []),
    ...(orgFoundedCrunchbaseUrl ? [orgFoundedCrunchbaseUrl] : []),
    ...(orgFoundedlinkedin_url ? [orgFoundedlinkedin_url] : []),
    ...(domainQueries.length > 0
      ? [{ bool: { should: domainQueries, minimum_should_match: 1 } }]
      : []),
    ...(industryNameQueries.length > 0
      ? [{ bool: { should: industryNameQueries, minimum_should_match: 1 } }]
      : []),
    ...(technologyQueries.length > 0
      ? [{ bool: { should: technologyQueries, minimum_should_match: 1 } }]
      : []),
    ...(annualRevenueRangeQuery ? [annualRevenueRangeQuery] : []),
    ...(employeeCountQueries.length > 0 ? [{ bool: { should: employeeCountQueries, minimum_should_match: 1 } }] : []),
    ...(companyKeywords.length > 0 ? [{ bool: { should: companyKeywords, minimum_should_match: 1 } }] : []),
    ...(companyLinkedInQueries ? [companyLinkedInQueries] : []),
  ];


  if (isKnown && isKnown.type) {
    const fieldsToCheck = [];
    
    const options = isKnown.options && isKnown.options.length > 0 
      ? isKnown.options 
      : ['domain', 'name'];
    
  
    if (options.includes('domain')) {
      fieldsToCheck.push('primary_domain');
    }
    if (options.includes('name')) {
      fieldsToCheck.push('name');
    }
    
    if (isKnown.type === 'known') {
      fieldsToCheck.forEach(field => {
        shouldQueries.push({
          exists: { field }
        });
      });
    } else if (isKnown.type === 'unknown') {
      shouldQueries.push({
        bool: {
          must_not: fieldsToCheck.map(field => ({
            exists: { field }
          }))
        }
      });
    }
  }

  // Get all must_not queries
  const getMustNotQueries = () => {
    const mustNotQueries = [
      ...excludeLocationQueries,
      ...excludeCityQueries,
      ...excludeStateQueries,
      ...(excludeDomainQueries.length ? [{
        bool: {
          should: excludeDomainQueries,
          minimum_should_match: 1
        }
      }] : []),
      ...(excludeIndustryNameQueries.length ? [{
        bool: {
          should: excludeIndustryNameQueries,
          minimum_should_match: 1
        }
      }] : []),
      ...(excludeKeywordQuery.length ? [{
        bool: {
          should: excludeKeywordQuery,
          minimum_should_match: 1
        }
      }] : []),
      ...(excludeCompanyLinkedInQueries.length ? [{
        bool: {
          should: excludeCompanyLinkedInQueries,
          minimum_should_match: 1
        }
      }] : [])
    ];

    return mustNotQueries;
  };

  const sortConfig = [
    { "q_score": { "order": "desc", "unmapped_type": "float", "missing": "_last" } },
    { "id.keyword": { "order": "asc", "missing": "_last" } }
  ];

  const queryBody = {
    query: {
      bool: {
        must: shouldQueries,
        must_not: getMustNotQueries(),
      },
    },
    from: from,
    size: per_page,
    sort: sortConfig,
    fields: ["createdAt"],
    track_total_hits: true,
  };

  // Add from parameter only if search_after is not provided
  if (!search_after || search_after.length === 0) {
    queryBody.from = from;
  } else {
    // Add search_after if it's provided
    queryBody.search_after = search_after;
  }
  // console.log('queryBody', JSON.stringify(queryBody, null, 2))
  try {
    // Enable field data access for search_after to work properly
    const enableFieldDataAccess = async () => {
      try {
        const validUrl = `${url}/_cluster/settings`.trim();
        await axios.put(
          validUrl,
          {
            persistent: {
              "indices.id_field_data.enabled": true,
            },
          },
          {
            headers: {
              "Content-Type": "application/json",
              Authorization: `ApiKey ${apiKey}`,
            },
          }
        );
      } catch (error) {
        console.error("Error enabling fielddata access:", error.message);
        if (error.response?.data) {
          console.error("Error details:", error.response.data);
        }
        throw error;
      }
    };

    // Only enable field data if we're using search_after
    if (search_after && search_after.length > 0) {
      await enableFieldDataAccess();
    }
    const weeklyTimestamp = getWeeklyTimestamp();
    const cacheKey = `${stringify({ queryBody })}:${weeklyTimestamp}:company`;
    let response;
    try {
      // Check if data is cached in Redis
      const cachedData = await redisClient.get(cacheKey);
      if (cachedData && !bypassCache) {
        response = parse(cachedData).data;
      } else {
        // If not cached, make the request to Elasticsearch
        //console.log('📤 Elasticsearch Query:', JSON.stringify(queryBody, null, 2));
        let config = {
          method: "post",
          maxBodyLength: Infinity,
          url: `${url}/companies_and_people_merged/_search`,
          headers: {
            "Content-Type": "application/json",
            "Cache-Control": "no-cache",
            Authorization: `ApiKey ${apiKey}`,
          },
          data: JSON.stringify(queryBody),
        };
        response = await axios(config);
        await redisClient.set(cacheKey, stringify({ data: response }), 'EX', 1209600);
      }
    } catch (error) {
      console.error('Error fetching company data:', error);
      throw error;
    }
    const hits = response?.data?.hits?.hits || [];
    const totalRecords = response?.data?.hits?.total?.value || 0;
    
    // Extract search_after value from the last hit
    let searchAfterValue = null;

    if (hits.length > 0) {
      const lastHit = hits[hits.length - 1];
      
      // Check if the sort field exists and use it for search_after
      if (lastHit.sort && lastHit.sort.length >= 2) {
        searchAfterValue = lastHit.sort;
        // console.log('New search_after from sort:', searchAfterValue);
      } else {
        // Fallback: Construct search_after using other fields
        console.warn('Sort field missing, constructing search_after from source fields');
        searchAfterValue = [null, lastHit._id]; // Fallback
      }

      // Update CompanySaved with the search_after value if batchId provided
      if (batchId) {
        // console.log(`Updating CompanySaved with new search_after for batch ${batchId}`);
        await CompanySaved.findOneAndUpdate(
          { batchId },
          { $set: { search_after: searchAfterValue } },
          { new: true }
        );
      }
      
      // Check if search_after is unchanged - would indicate end of results or an issue
      if (search_after && JSON.stringify(searchAfterValue) === JSON.stringify(search_after)) {
        console.warn('Search_after unchanged, potentially at end of results or an issue occurred');
      }
    }
      const results = prioritizeExactMatches(
      hits.map((hit) => hit._source),
      (company) => getCompanyExactMatchScore(company, filteredParams)
    );


    return {
      records: results,
      totalRecords: totalRecords,
      currentPage: startFrom,
      per_page: per_page,
      search_after: searchAfterValue // Return the new search_after value
    };
  } catch (error) {
    if (error.response) {
      console.error(
        "Response error:",
        error.response.status,
        error.response.data
      );
    } else if (error.request) {
      console.error("No response received:", error.request);
    } else {
      console.error("Request setup error:", error.message);
    }
    
    // Return empty results on error
    return {
      records: [],
      totalRecords: 0,
      currentPage: startFrom,
      per_page: per_page,
      search_after: null,
      error: error.message
    };
  }
}
export async function getLeadsCountByIntentTopic({ filteredParams }) {
  const apiKey = process.env.ELASTIC_SEARCH_API_KEY;
  const url = process.env.ELASTIC_SEARCH_URL;
  
  const intentTopic = filteredParams.query?.intentTopic || filteredParams.intentTopic;
  const queryBody = {
    query: {
      bool: {
        must: [
          {
            term: {
              "company_ref": "person"
            }
          },
          {
            exists: {
              field: "email"
            }
          },
          {
            has_parent: {
              parent_type: "company",
              query: {
                nested: {
                  path: "intent",
                  query: {
                    bool: {
                      must: [
                        {
                          terms: {
                            "intent.topic.keyword": intentTopic
                          }
                        }
                      ]
                    }
                  }
                }
              }
            }
          }
        ]
      }
    },
    size: 0,
    track_total_hits: true
  };

  try {
    const config = {
      method: "post",
      maxBodyLength: Infinity,
      url: `${url}/companies_and_people_merged/_search`,
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": "no-cache",
        Authorization: `ApiKey ${apiKey}`,
      },
      data: JSON.stringify(queryBody),
    };

    const response = await axios(config);
    const totalRecords = response?.data?.hits?.total?.value || 0;
    const result = {
      pagination: {
        total_entries: totalRecords,
      },
    };

    return result;
  } catch (error) {
    console.error(':x: Error getting leads count:', error.response?.data || error.message);
    return {
      total_entries: 0
    };
  }
}
