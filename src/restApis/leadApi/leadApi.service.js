import axios from 'axios'
import * as billingService from '../../billing/billing.service.js'
import WorkSpace from '../../workSpaces/models/workSpace.model.js'
import LeadsUsage from '../../leads/models/lead-usage.model.js'
import VerifyLeads from '../../leads/models/verified-leads.model.js'
import { stringify, parse } from 'flatted';
import leadfinderRedisConnection from '../../leads/leadFinderRedisClient.js'
import { countryVariants } from '../../leads/filterConfig.js'
import LeadSaved from '../../leads/models/leads.saved.model.js'

const sanitizeString = (input) => {
  return input
    .replace(/\band\b/gi, "&")
    .replace(/\bor\b/gi, "||")
    .trim();
}

const sanitizeStringReverse = (input) => {
  return input
    ?.replace(/&/g, "and")
    ?.replace(/\|\|/g, "or")
    ?.trim();
};

const redisClient = leadfinderRedisConnection;

export async function getSearchedLead(filteredParams, workspaceId) {
  let batchId = null;
  let search_after =null

  // Validate workspace has sufficient credits
  const workspaceDoc = await WorkSpace.findById(workspaceId);
  if (!workspaceDoc) {
    return {
      status: 'fail',
      message: 'Workspace not found'
    };
  }

  const currentUsage = await billingService.findUserPlanUsage(workspaceDoc);
  const availableCredits = currentUsage?.leadsCredits || 0;

  if (availableCredits <= 0) {
    return {
      status: 'error',
      message: 'Insufficient lead credits. Please add more credits to continue.',
      records: [],
      totalRecords: 0,
      credits: 0,
      currentPage: filteredParams.page || 1,
      perPage: filteredParams.perPage || 100
    };
  }
  const {
    name,
    states,
    locations,
    titles,
    managementLevels,
    departments,
    matchedSkill,
    industries,
    technologies,
    companyDomains,
    excludeCompanyDomains,
    employeeCount,
    city,
    annualRevenue,
    totalFunding,
    fundingRange,
    fundingDate,
    showIntent,
    languages,
    mustLanguages,
    companyName,
    linkedinUrl,
    intentScores,
    intent,
    intentTopic,
    keywords,
    excludeKeywords,
    companyKeywords,
    excludeCompanyKeywords,
    allResults,
    start,
    end,
    startFrom,
    perPage,
    // exclusion parameters
    excludeLocations,
    excludeCity,
    excludeTitles,
    excludeIndustries,
    excludeStates,
    matchMode = "all",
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

  const industryQueries = (industries || []).map((industry) => ({
    match: { "industry": sanitizeString(industry).toLowerCase() },
  }));

  const domainQueries = (companyDomains || []).map((domain) => ({
    match_phrase: domain.includes('.') || domain.startsWith('www.')
      ? { "primary_domain": domain }
      : { "name": domain },
  }))

  const excludeDomainQueries = (excludeCompanyDomains || []).map((domain) => ({
    match_phrase: domain.includes('.') || domain.startsWith('www.')
      ? { "primary_domain": domain }
      : { "name": domain },
  }))

  const fundingQueries = (totalFunding || []).map((funding) => ({
    match: { "total_funding": funding },
  }));

  // const revenueQueries = (annualRevenue || []).map((revenue) => ({
  //   match: { "organization.annualRevenue": revenue },
  // }));

  const annualRevenueRangeQuery =
  annualRevenue?.length === 2
      ? {
        range: {
          "annualRevenue": {
            gte: annualRevenue[0], // Minimum value
            lte: annualRevenue[1], // Maximum value
          },
        },
      }
      : null

  const keywordQueries = (keywords || []).map((keyword) => ({
    multi_match: {
      query: keyword,
      type: "phrase",
      fields: Array.isArray(matchedSkill) && matchedSkill.length > 0 ? matchedSkill : matchAgainstMap.keywords
    },
  }));

  const excludeKeywordQuery = (excludeKeywords || []).map((keyword) => ({
    multi_match: {
      query: keyword,
      type: "phrase",
      fields: matchedSkill?.length ? matchedSkill : matchAgainstMap.keywords,
    },
  }))

  const companyKeywordsQueries = (companyKeywords || []).map((keyword) => ({
    multi_match: {
      query: keyword,
      type: "phrase",
      fields: ["name", "short_description", "seo_description", "keywords", "industries"],
    },
  }));

  const excludeCompanyKeywordsQueries = (excludeCompanyKeywords || []).map((keyword) => ({
    multi_match: {
      query: keyword,
      type: "phrase",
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

  const managementLevelQueries = (managementLevels || []).flatMap((level) => {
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
    // multi_match: {
    //   query: location,
    //   fields: ["country"],
    // },
    match_phrase: {
      "country": location
    }
  }));

  const stateQueries = (states || []).map((state) => ({
    multi_match: {
      query: state,
      fields: ["state"],
    },
  }));

  const cityQueries = (city || []).map((city) => ({
    multi_match: {
      query: city,
      fields: ["city"],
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

  const mustLanguagesQueries = (mustLanguages || []).map((language) => ({
    match: {
      languages: language, // Match each language individually
    },
  }));

  // Combine mustLanguages queries into a single bool query with "must"
  const mustLanguagesCombinedQuery = mustLanguages?.length
    ? {
      bool: {
        must: mustLanguagesQueries
      },
    }
    : null

    const rangeQueries = [];

    // Handle normal array format with two numbers ["10", "300"]
    if (employeeCount?.length === 2 && 
        !employeeCount[0].includes(',') && 
        !employeeCount[1].includes(',')) {
      rangeQueries.push({
        range: {
          "estimated_num_employees": {
            gte: parseInt(employeeCount[0]),
            lte: parseInt(employeeCount[1])
          }
        }
      });
    } 
    // Handle array of string ranges ["10,100", "200,300"]
    else if (employeeCount?.length > 0) {
      employeeCount.forEach(range => {
        if (typeof range === 'string' && range.includes(',')) {
          const [min, max] = range.split(',').map(Number);
          rangeQueries.push({
            range: {
              "estimated_num_employees": {
                gte: min,
                lte: max
              }
            }
          });
        } else {
          // Handle single value
          const value = parseInt(range);
          if (!isNaN(value)) {
            rangeQueries.push({
              range: {
                "estimated_num_employees": {
                  gte: value,
                  lte: value
                }
              }
            });
          }
        }
      });
    }

  const companyNameQueries = companyName
    ? { match: { "name": { query: companyName, operator: "and" } } }
    : null;

  const normalizeLinkedInUrl = (url) => {
  try {
    // Ensure it has a protocol, or URL() will throw
    let formatted = url.startsWith("http") ? url : `https://${url}`;

    const u = new URL(formatted);

    // Force "https://www." + linkedin.com domain, remove trailing slash
    const hostname = u.hostname.includes("www.")
      ? u.hostname
      : `www.${u.hostname.replace(/^www\./, "")}`;

    return `http://${hostname}${u.pathname.replace(/\/$/, "")}`;
  } catch {
    return url.trim();
  }
  };


  const linkedInUrlQueries =
    linkedinUrl && linkedinUrl.length > 0
      ? {
          bool: {
            should: linkedinUrl.map((url) => ({
              term: {
                "linkedin_url.keyword": normalizeLinkedInUrl(url),
              },
            })),
            minimum_should_match: 1,
          },
        }
      : null;

  const nameQueries = name
    ? { match: { name: { query: name, operator: "and" } } }
    : null;

  // funding range query
  const fundingRangeQuery = fundingRange ? {
    bool: {
      should: [
        {
          range: {
            "total_funding": {
              gte: fundingRange[0],
              lte: fundingRange[1]
            }
          }
        }
      ],
      minimum_should_match: 1
    }
  } : null;

  // funding date query
  const fundingDateQuery = fundingDate ? {
    bool: {
      should: [
        {
          range: {
            "latest_funding_round_date": {
              format: "yyyy-MM-dd HH:mm:ss||strict_date_optional_time||epoch_millis",
              gte: fundingDate[0],
              lte: fundingDate[1]
            }
          }
        }
      ],
      minimum_should_match: 1
    }
  } : null;

  // Exclude queries
  const excludeLocationQueries = (excludeLocations || []).map((location) => ({
    bool: {
      should: [
        {
          match_phrase: {
            "country": location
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
            "city": city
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
          bool: {
            must: [
              {
                multi_match: {
                  query: state,
                  type: "phrase",
                  fields: ["city", "state", "country", "raw_address"],
                },
              },
            ],
          },
        },
      ],
      minimum_should_match: 1,
    },
  }));

  const excludeTitleQueries = (excludeTitles || []).map((title) => ({
    bool: {
      should: [
        {
          multi_match: {
            fields: ["title"],
            query: title,
            type: "phrase",
          },
        },
      ],
      minimum_should_match: 1,
    },
  }));

  const excludeIndustryQueries = (excludeIndustries || []).map((industry) => ({
    match: { "industry": sanitizeString(industry).toLowerCase() },
  }));

  const shouldQueries = [
    // Person-level queries
    ...(locationQueries.length
      ? [{ bool: { should: locationQueries, minimum_should_match: 1 } }]
      : []),
    ...(stateQueries.length
      ? [{ bool: { should: stateQueries } }]
      : []),
    ...(cityQueries.length
      ? [{ bool: { should: cityQueries } }]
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
    ...(keywordQueries.length ? [{ bool: { should: keywordQueries } }] : []),
    // likedin url querys
    ...(linkedInUrlQueries
      ? [{ bool: { should: [linkedInUrlQueries], minimum_should_match: 1 } }]
      : []),

    // Organization-level queries (need has_parent)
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
              minimum_should_match: 1
            }
          },
          score: true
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
      : [])
  ];
  // console.log('11111111111111111111111111111111111111111111111111', employeeCount)
  const apiKey = process.env.ELASTIC_SEARCH_API_KEY;
  const url = process.env.ELASTIC_SEARCH_URL;

  // Set up pagination (1 record per page)
  const from = !allResults ? (startFrom - 1) * perPage : startFrom;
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

  // Process companyDomains
  const { terms: domainTerms, matches: domainMatches } =
    seperateTermsAndMatches(companyDomains || []);
  if (domainTerms.length) {
    matchAgainstMap.companyDomains.forEach((field) => {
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

  // const { terms: employeeCountTerms, matches: employeeCountMatches } = seperateTermsAndMatches(employeeCount || []);
  // if (employeeCountTerms.length) {
  //   matchAgainstMap.employeeCount.forEach((field) => {
  //     bool.should.push({
  //       terms: {
  //         [`${field}.keyword`]: employeeCountTerms,
  //       },
  //     });
  //   });
  // }
  if (employeeCount && employeeCount.length) {
    employeeCount.forEach((range) => {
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

  // // Process employeeCount
  // if (employeeCount) {
  //   bool.should.push({
  //     match: {
  //       'organization.estimated_num_employees': employeeCount,
  //     },
  //   });
  // }

  // Process totalFunding
  if (totalFunding && totalFunding.length) {
    bool.should.push({
      terms: {
        "total_funding": totalFunding,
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
          const countrySynonym = countrySynonyms.find((country) =>
            country.synonyms.includes(part)
          );
          if (countrySynonym) part = countrySynonym.key;
          must.push({
            multi_match: {
              query: part,
              type: "phrase",
              fields: matchAgainstMap.locations,
            },
          });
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
  //           fields: matchAgainstMap.employeeCount,
  //         },
  //       };
  //     }),
  //   );
  // }

  // domainMatches   companyDomains

  if (domainMatches.length) {
    bool.should.push(
      ...domainMatches.map((company_domain) => {
        return {
          multi_match: {
            query: company_domain,
            type: "phrase",
            fields: matchAgainstMap.companyDomains,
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
  const baseMustQueries = [
    ...baseQueries,
    ...(nameQueries ? [nameQueries] : []),
    ...(companyNameQueries ? [companyNameQueries] : []),
    ...(linkedInUrlQueries ? [linkedInUrlQueries] : []),
    ...(mustLanguagesCombinedQuery ? [mustLanguagesCombinedQuery] : []),
  ];

  const mustQueries =
    matchMode === "all"
      ? [...baseMustQueries, ...shouldQueries]
      : baseMustQueries;

  const boolQuery =
    matchMode === "any"
      ? {
          must: mustQueries,
          ...(shouldQueries.length && {
          should: shouldQueries,
          minimum_should_match: 1,
          }),
        }
      : {
          must: mustQueries,
        };


  const getMustNotQueries = () => {
    const mustNotQueries = [];

    // Add location exclusions (person-level)
    if (excludeLocationQueries.length) {
      mustNotQueries.push(...excludeLocationQueries);
    }

    // Add city exclusions (person-level)
    if (excludeCityQueries.length) {
      mustNotQueries.push(...excludeCityQueries);
    }

    // Add state exclusions (person-level)
    if (excludeStateQueries.length) {
      mustNotQueries.push(...excludeStateQueries);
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

    return mustNotQueries;
  };

  try {
    // const batchSize =
    //   (end - start > 9999) ? 100 :
    //     (end - start > 999 && end - start < 9999) ? 100 :
    //       (end - start > 99 && end - start < 999) ? 100 : end - start;
    const batchSize =
      (end - start > 9999) ? 100 :
        (end - start > 999 && end - start < 9999) ? 100 : 100;


    console.log('batchSize', batchSize);

    let response;
    const excludeSources = {
      excludes: [
        "personal_emails",
        // "intent"
      ]
    };
    const sourceField = intentScores || intentTopic ? excludeSources : undefined;
    const mustNotQueries = getMustNotQueries();

    const fetchCompanyDetails = async (companyIds, apiKey, url) => {
      try {
        // console.log('Fetching companies for IDs:', companyIds);

        if (!companyIds?.length) {
          console.log('No company IDs to fetch');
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
            company.intent = hit.inner_hits.intent.hits.hits.map(intentHit => {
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
        const companyMap = await fetchCompanyDetails(companyIds, apiKey, url);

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

    const page = typeof filteredParams.page !== 'undefined' ? filteredParams.page - 1 : 0;
    const perPage = typeof filteredParams.perPage !== 'undefined' ? filteredParams.perPage : 100;
    // Calculate the correct 'from' value
    const from = page * perPage;

    const findSavedObj = await LeadSaved.findOne({ batchId });
    const previousSearchAfter = findSavedObj?.search_after || null;

    let searchAfterValue = null;
    const sortConfig = [
      { "q_score": { "order": "desc", "unmapped_type": "float", "missing": "_last" } },
      { "_id": { "order": "asc", "missing": "_last" } }
    ];

    const commonQueryParts = {
      _source: sourceField,
      query: {
        bool: {
          ...boolQuery,
          ...(mustNotQueries.length > 0 && { must_not: mustNotQueries }),
        }
      },
      sort: sortConfig
    };

    const queryBody = (start >= 1 || end >= 1)
      ? {
        ...commonQueryParts,
        size: batchSize,
        fields: ["createdAt"],
        ...(search_after?.length > 0 && { search_after }),
      }
      : {
        ...commonQueryParts,
        from: from,
        size: perPage,
        track_total_hits: true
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
      const bypassCache = false; // ✅ Set to true to bypass cache during debugging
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
        response = await axios(config);
        // console.log("response received from central database............");
        // console.log('📥 Elasticsearch Full Response:', JSON.stringify(response?.data, null, 2));
        await redisClient.set(cacheKey, stringify({ data: response }), 'EX', 1209600);
        // console.log("key has been set in redis....")
      }
    } catch (error) {
      console.error('❌ Error fetching data:', error);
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
      //     perPage,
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
          // Don't return here, let it fall through to the common return point
          allResults = [];
        }
      }
    } else {
      if (search_after) {
        allResults = response.data.hits.hits.map(hit => hit._source);
      } else {
        allResults = await processResults(response.data.hits.hits, apiKey, url);
        console.log(`allResults: ${allResults.length}`);
      }

    }

    // Prepare the response data
    const responseData = {
      status: 'success',
      records: allResults,
      totalRecords,
      search_after: searchAfterValue, // ✅ Returning the search_after
      currentPage: from,
      credits: allResults.length,
      perPage,
      totalPages: Math.ceil(totalRecords / perPage)
    };

    // Deduct credits for the actual results returned
    if (allResults.length > 0) {
      await deductLeadCredit(workspaceId, allResults.length);

      // Log usage for audit trail
      await LeadsUsage.create({
        user: workspaceDoc.createdBy,
        amount: allResults.length.toString(),
        workspaceId,
        type: 'Credit used'
      });
    }

    return responseData;
  } catch (error) {
    console.error("❌ Final error:", error.message);

    // Default error message
    let errorMessage = `Error: ${error.message}`;

    // If error.response exists, use its status and data
    if (error.response) {
      errorMessage = `Error ${error.response.status}: ${error.response.data}`;
    }

    return {
      status: 'error',
      message: errorMessage,
      records: [],
      totalRecords: 0,
      credits: 0,
      currentPage: from,
      perPage,
    };
  }
}

export const seperateTermsAndMatches = (strings) => {
  const terms = []
  const matches = []
  strings.forEach((string) => {
    string.match(/^".*"$/)
      ? terms.push(string.replace(/^"|"$/g, ''))
      : matches.push(string)
  })
  return { terms, matches }
}

export const countrySynonyms = [
  {
    key: 'United States',
    synonyms: [
      'US',
      'USA',
      'United States',
      'United States of America',
      'America'
    ]
  },
  {
    key: 'United Kingdom',
    synonyms: ['UK', 'United Kingdom']
  },
  {
    key: 'United Arab Emirates',
    synonyms: ['UAE', 'United Arab Emirates']
  }
]

export const matchAgainstMap = {
  countries: ['city', 'state', 'country'],
  titles: ['title'],
  departments: ['departments', 'subdepartments'],
  industries: ['organization.industry'],
  technologies: [
    'organization.technology_names',
    'organization.current_technologies.name'
  ],
  companyDomains: ['organization.primary_domain'],
  employeeCount: ['organization.estimated_num_employees'],
  annualRevenue: ['organization.annual_revenue'],
  totalFunding: ['organization.total_funding'],
  keywords: ['organization.keywords']
}

export async function deductLeadCredit(workspaceId, leadsCount) {
  const workspace = await WorkSpace.findById(workspaceId);
  if (!workspace) {
    throw new Error('Workspace not found');
  }

  await billingService.findUserPlanUsage(workspace);

  return billingService.updateUserUsage(workspace, {
    $inc: {
      leadsCredits: -leadsCount,
      dailyLeadLimit: -leadsCount
    }
  });
}



export async function getFilterCompany({ filteredParams, workspaceId }) {
  
  const apiKey = process.env.ELASTIC_SEARCH_API_KEY;
  const url = process.env.ELASTIC_SEARCH_URL;
  const { startFrom, perPage } = filteredParams;

  const citys = filteredParams?.citys || [];
  const states = filteredParams?.states || [];
  const techstacks = filteredParams?.techstack || [];
  const locations = filteredParams?.locations || [];
  const industries = filteredParams?.industries || [];
  const employee_counts = filteredParams?.employeeCount || [];
  const organizationIds = filteredParams?.organizationIds || [];
  const orgName = filteredParams?.orgName || null;
  const founded_year = filteredParams?.foundedYear || null;
  const crunchbase_url = filteredParams?.crunchbaseUrl || null;
  const linkedin_url = filteredParams?.linkedinUrl || null;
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
    annualRevenue = null,
    employees = null,
    companyKeywords = null,
    excludeKeywords = null
  } = filteredParams || {};

  const from = (startFrom - 1) * perPage;
  const locationQueries = locations.flatMap((location) => {
    const queries = [
      {
        multi_match: {
          query: location,
          fields: [
            "raw_address",
            "country",
          ],
          type: "phrase",
        },
      },
    ];

    Object.entries(countryVariants).forEach(([country, variants]) => {
      if (variants.some((variant) => location.toLowerCase() === variant.toLowerCase())) {
        variants.forEach((variant) => {
          queries.push({
            multi_match: {
              query: variant,
              fields: [
                "raw_address",
                "country",
              ],
              type: "phrase",
            },
          });
        });
      }
    });

    return queries;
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
    ? { match: { name: { query: orgName, operator: "and" } } }
    : null;

  const orgFoundedYearQueries = founded_year
    ? { match: { "founded_year": { query: founded_year, operator: "and" } } }
    : null;
  const orgFoundedCrunchbaseUrl = crunchbase_url
    ? { match: { "crunchbase_url": { query: crunchbase_url, operator: "and" } } }
    : null;
  // const orgFoundedlinkedin_url = linkedin_url
  //   ? { match: { linkedin_url: { query: linkedin_url[0], operator: "and" } } }
  //   : null;

  const normalizeLinkedInUrl = (url) => {
  try {
    // Ensure it has a protocol, or URL() will throw
    let formatted = url.startsWith("http") ? url : `https://${url}`;

    const u = new URL(formatted);

    // Force "https://www." + linkedin.com domain, remove trailing slash
    const hostname = u.hostname.includes("www.")
      ? u.hostname
      : `www.${u.hostname.replace(/^www\./, "")}`;

    return `https://${hostname}${u.pathname.replace(/\/$/, "")}`;
  } catch {
    return url.trim();
  }
  };

  const orgFoundedlinkedin_url =
    linkedin_url && linkedin_url.length > 0
      ? {
          bool: {
            should: linkedin_url.map((url) => ({
              match: {
                linkedin_url: {
                  // query: url,
                  query: normalizeLinkedInUrl(url),
                  operator: "and",
                },
              },
            })),
            minimum_should_match: 1,
          },
        }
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
    bool: {
      should: [
        {
          match: domain.includes('.') || domain.startsWith('www.')
            ? { "primary_domain": domain }
            : { "name": domain },
        }
      ],
      minimum_should_match: 1,
    },
  }));

  const excludeDomainQueries = (excludeDomain || []).map((domain) => ({
    bool: {
      should: [
        {
          match: domain.includes('.') || domain.startsWith('www.')
            ? { "primary_domain": domain }
            : { "name": domain },
        }
      ],
      minimum_should_match: 1,
    },
  }));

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
    annualRevenue?.length === 2
      ? {
        bool: {
          should: [
            {
              range: {
                "annual_revenue": {
                  gte: annualRevenue[0],
                  lte: annualRevenue[1]
                }
              }
            },
            {
              range: {
                "total_funding": {
                  gte: annualRevenue[0],
                  lte: annualRevenue[1]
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
  const companyKeyword = (companyKeywords || []).map((keyword) => ({
    multi_match: {
      query: keyword,
      type: "phrase",
      fields: ["name", "description", "short_description", "seo_description", "keywords", "technology_names"],
    },
  }));

  const excludeKeywordQuery = (excludeKeywords || []).map((keyword) => ({
    multi_match: {
      query: keyword,
      type: "phrase",
      fields: ["name", "description", "short_description", "seo_description", "keywords", "technology_names"],
    },
  }))

  // exclude location
  const excludeLocationQueries = (excludeCountry || []).map((location) => ({
    bool: {
      should: [
        {
          match_phrase: {
            "raw_address": location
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
    ...(orgNameQueries ? [orgNameQueries] : []),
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
    ...(companyKeyword.length > 0 ? [{ bool: { should: companyKeyword, minimum_should_match: 1 } }] : []),
  ];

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
      }] : [])
    ];

    return mustNotQueries;
  };

  const queryBody = {
    query: {
      bool: {
        must: shouldQueries,
        must_not: getMustNotQueries(),
      },
    },
    from: from,
    size: perPage,
    track_total_hits: true,
  };
  // console.log('queryBody', JSON.stringify(queryBody, null, 2))      
  try {
    const weeklyTimestamp = getWeeklyTimestamp();
    const cacheKey = `${stringify({ queryBody })}:${weeklyTimestamp}:company`;
    let response;
    try {
      // Check if data is cached in Redis
      const cachedData = await redisClient.get(cacheKey);
      if (cachedData) {
        response = parse(cachedData).data;
      } else {
        // If not cached, make the request to Elasticsearch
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
      console.error('Error fetching data:', error);
      throw error;
    }
    const hits = response?.data?.hits?.hits;
    const totalRecords = response?.data?.hits?.total?.value;

    if (hits.length > 0) {
      const result = hits.map((hit) => hit._source);
      const leadsCount = result.length
      await deductLeadCredit(workspaceId, leadsCount)
      return {
        status: 'success',
        records: result,
        credits: result.length,
        totalRecords: totalRecords,
        currentPage: startFrom,
        perPage: perPage,
      };
    } else {
      return {
        status: 'error',
        message: 'No records found for the given filters',
        records: [],
        totalRecords: 0,
        credits: 0,
        currentPage: startFrom,
        perPage: perPage,
      };
    }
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


const fetchCompanyDetails = async (companyIds, apiKey, url) => {
  try {

    if (!companyIds?.length) {
      return {};
    }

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
      query._source = {
        excludes: ["intent"]
      };
    }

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

    const companyMap = {};
    response.data.hits.hits.forEach(hit => {
      const company = { ...hit._source };

      if (intentTopic?.length && hit.inner_hits?.intent?.hits?.hits) {
        company.intent = hit.inner_hits.intent.hits.hits.map(intentHit => {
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
      }

      companyMap[hit._id] = company;
    });

    return companyMap;
  } catch (error) {
    console.error("Error fetching company details:", error.response?.data || error.message);
    return {};
  }
};

export async function getLeadsEnrichment({ leadId, workspaceId }) {
  
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  const isEmail = emailRegex.test(leadId);
  const apiKey = process.env.ELASTIC_SEARCH_API_KEY;
  const url = process.env.ELASTIC_SEARCH_URL;

  const queryBody = isEmail
    ? {
        query: {
          term: {
            "email.keyword": leadId,
          },
        },
      }
    : {
        query: {
          term: {
            _id: leadId,
          },
        },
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

    if (hits.length > 0) {
      const result = hits.map((hit) => {
        const person = hit._source;
        const companyId = person?.company_ref?.parent;

        if (companyId) {
          const companyData = fetchCompanyDetails([companyId], apiKey, url);
          if (companyData && companyData[companyId]) {
            return {
              ...person,
              organization: companyData[companyId],
            };
          }
        }

        return {
          ...person,
          organization: {
            _debug: {
              companyId,
              found: false,
              reason: !companyId ? 'no_company_id' : 'company_not_found',
            },
          },
        };
      });

      const leadsCount = result.length;
      await deductLeadCredit(workspaceId, leadsCount);

      return {
        status: 'success',
        records: result,
        credits: result.length,
        totalRecords: hits.length,
        currentPage: 1,
        per_page: hits.length,
      };
    } else {
      return {
        status: 'error',
        message: 'No records found for the given filters',
        records: [],
        totalRecords: 0,
        credits: 0,
        currentPage: 1,
        per_page: 0,
      };
    }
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

export async function getEnrichmentByLinkedin({ leadIds, workspaceId, page, perPage }) {
  if (!Array.isArray(leadIds) || leadIds.length === 0) {
    return {
      status: "error",
      message: "leadIds must be a non-empty array",
      records: [],
      totalRecords: 0,
      credits: 0,
    };
  }

  const linkedinRegex = /linkedin\.com\/in\/[\w-]+/;
  const trimmed = leadIds.map((v) => (typeof v === "string" ? v.trim() : v));
  const invalid = trimmed.filter((id) => {
    const isLinkedIn = linkedinRegex.test(id);
    return !isLinkedIn;
  });

  if (invalid.length > 0) {
    return {
      status: "error",
      message: `Invalid leadIds provided (${invalid.length}). Must be valid LinkedIn URL.`,
      records: [],
    };
  }

  const apiKey = process.env.ELASTIC_SEARCH_API_KEY;
  const url = process.env.ELASTIC_SEARCH_URL;

  const pageNumber = Number.isInteger(page) && page > 0 ? page - 1 : 0;
  const limit = Number.isInteger(perPage) && perPage > 0 ? perPage : 20;
  const from = pageNumber * limit;

  const queryBody = {
    query: {
      terms: {
        "linkedin_url.keyword": leadIds,
      },
    },
    size: limit,
    from,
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
    const hits = response.data.hits.hits || [];

    if (hits.length > 0) {
      const result = await Promise.all(
        hits.map(async (hit) => {
          const person = hit._source;
          const companyId = person?.company_ref?.parent;

          if (companyId) {
            const companyData = await fetchCompanyDetails([companyId], apiKey, url);

            if (companyData && companyData[companyId]) {
              return {
                personal_emails: person.personal_emails,
                work_emails: person.work_emails,
                phone_numbers: person.phone_numbers,
                title: person.title,
                first_name: person.first_name,
                last_name: person.last_name,
                linkedin_url: person.linkedin_url,
                company: {
                  name: companyData[companyId]?.name || "",
                  domain: companyData[companyId]?.primary_domain || "",
                },
              };
            }
          }

          return {
            personal_emails: person.personal_emails,
            work_emails: person.work_emails,
            phone_numbers: person.phone_numbers,
            title: person.title,
            first_name: person.first_name,
            last_name: person.last_name,
            linkedin_url: person.linkedin_url,
            company: {
              _debug: {
                companyId,
                found: false,
                reason: !companyId ? "no_company_id" : "company_not_found",
              },
            },
          };
        })
      );

      const leadsCount = result.length;

      await deductLeadCredit(workspaceId, leadsCount);

      return {
        status: "success",
        records: result,
        credits: leadsCount,
        totalRecords: hits.length,
        currentPage: 1,
        per_page: hits.length,
      };
    } else {
      return {
        status: "error",
        message: "No records found for the given LinkedIn URLs",
        records: [],
        totalRecords: 0,
        credits: 0,
        currentPage: 1,
        per_page: 0,
      };
    }
  } catch (error) {
    if (error.response) {
      console.error("Response error:", error.response.status, error.response.data);
    } else if (error.request) {
      console.error("No response received:", error.request);
    } else {
      console.error("Request setup error:", error.message);
    }
    throw error;
  }
};

export async function getEnrichmentByPhone({ leadIds, workspaceId, page, perPage }) {

  const apiKey = process.env.ELASTIC_SEARCH_API_KEY;
  const url = process.env.ELASTIC_SEARCH_URL;

  const pageNumber = Number.isInteger(page) && page > 0 ? page - 1 : 0;
  const limit = Number.isInteger(perPage) && perPage > 0 ? perPage : 20;
  const from = pageNumber * limit;

  const phoneRegex = /^\+[1-9]\d{1,14}$/;
  const trimmed = leadIds.map((v) => (typeof v === "string" ? v.trim() : v));
  const invalid = trimmed.filter((id) => {
    const isPhone = phoneRegex.test(id);
    return !isPhone;
  });

  if (invalid.length > 0) {
    return {
      status: "error",
      message: `Invalid leadIds provided (${invalid.length}). Must be valid Phone Number.`,
      records: [],
    };
  }

  const queryBody = {
    "query": {
      "terms": {
        "phone_numbers.sanitized_number.keyword": leadIds
      }
    },
    size: limit,
    from,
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
    const hits = response.data.hits.hits || [];

    if (hits.length > 0) {
      const result = await Promise.all(
        hits.map(async (hit) => {
          const person = hit._source;
          const companyId = person?.company_ref?.parent;

          if (companyId) {
            const companyData = await fetchCompanyDetails([companyId], apiKey, url);

            if (companyData && companyData[companyId]) {
              return {
                personal_emails: person.personal_emails,
                work_emails: person.work_emails,
                phone_numbers: person.phone_numbers,
                title: person.title,
                first_name: person.first_name,
                last_name: person.last_name,
                linkedin_url: person.linkedin_url,
                company: {
                  name: companyData[companyId]?.name || "",
                  domain: companyData[companyId]?.primary_domain || "",
                },
              };
            }
          }

          return {
            personal_emails: person.personal_emails,
            work_emails: person.work_emails,
            phone_numbers: person.phone_numbers,
            title: person.title,
            first_name: person.first_name,
            last_name: person.last_name,
            linkedin_url: person.linkedin_url,
            company: {
              _debug: {
                companyId,
                found: false,
                reason: !companyId ? "no_company_id" : "company_not_found",
              },
            },
          };
        })
      );

      const leadsCount = result.length;

      await deductLeadCredit(workspaceId, leadsCount);

      return {
        status: "success",
        records: result,
        credits: leadsCount,
        totalRecords: hits.length,
        currentPage: 1,
        per_page: hits.length,
      };
    } else {
      return {
        status: "error",
        message: "No records found for the given phone numbers",
        records: [],
        totalRecords: 0,
        credits: 0,
        currentPage: 1,
        per_page: 0,
      };
    }
  } catch (error) {
    if (error.response) {
      console.error("Response error:", error.response.status, error.response.data);
    } else if (error.request) {
      console.error("No response received:", error.request);
    } else {
      console.error("Request setup error:", error.message);
    }
    throw error;
  }
};

export async function getLeadsEnrichmentByDomain({ leadIds, workspaceId, page, perPage }) {
  const apiKey = process.env.ELASTIC_SEARCH_API_KEY;
  const url = process.env.ELASTIC_SEARCH_URL;

  const domainList = Array.isArray(leadIds) ? leadIds.filter(Boolean) : leadIds ? [leadIds] : [];

  if (domainList.length === 0) {
    return {
      status: "error",
      message: "No domains provided",
      records: [],
      totalRecords: 0,
      credits: 0,
      currentPage: 1,
      per_page: 0,
    };
  }

  const domainRegex = /^[a-z0-9.-]+\.[a-z]{2,}$/i;
  const trimmed = leadIds.map((v) => (typeof v === "string" ? v.trim() : v));
  const invalid = trimmed.filter((id) => {
    const isDomain = domainRegex.test(id);
    return !isDomain;
  });

  if (invalid.length > 0) {
    return {
      status: "error",
      message: `Invalid leadIds provided (${invalid.length}). Must be valid Domain.`,
      records: [],
    };
  }

  const pageNumber = Number.isInteger(page) && page > 0 ? page - 1 : 0;
  const limit = Number.isInteger(perPage) && perPage > 0 ? perPage : 20;
  const from = pageNumber * limit;

  const shouldClauses = domainList.map((d) => ({
    wildcard: { "email.keyword": `*@${d.replace(/^\*@?/, "")}` },
  }));

  const employeeQuery = {
    _source: {
      excludes: ["functions", "education", "employment_history"],
    },
    track_total_hits: true,
    query: {
      bool: {
        should: shouldClauses,
        minimum_should_match: 1,
      },
    },
    size: limit,
    from,
  };

  try {
    const employeeResponse = await axios({
      method: "post",
      maxBodyLength: Infinity,
      url: `${url}/companies_and_people_merged/_search`,
      data: JSON.stringify(employeeQuery),
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": "no-cache",
        Authorization: `ApiKey ${apiKey}`,
      },
    });

    const hits = employeeResponse.data?.hits?.hits || [];

    if (hits.length > 0) {
      const result = await Promise.all(
        hits.map(async (hit) => {
          const employee = hit._source;

          return {
            personal_emails: employee.personal_emails,
            work_emails: employee.work_emails,
            phones: employee.phone_numbers,
            title: employee.title,
            first_name: employee.first_name,
            last_name: employee.last_name,
            linkedin_url: employee.linkedin_url,
          };
        })
      );

      const leadsCount = result.length;

      await deductLeadCredit(workspaceId, leadsCount);

      return {
        status: "success",
        records: result,
        credits: leadsCount,
        totalRecords: hits.length,
        currentPage: 1,
        per_page: hits.length,
      };
    } else {
      return {
        status: "error",
        message: "No records found for the given domain",
        records: [],
        totalRecords: 0,
        credits: 0,
        currentPage: 1,
        per_page: 0,
      };
    }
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

export async function getEnrichmentByEmail({ leadIds, workspaceId, page, perPage }) {
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  const trimmed = leadIds.map((v) => (typeof v === "string" ? v.trim() : v));

  const invalid = trimmed.filter((email) => {
    return typeof email !== "string" || !emailRegex.test(email);
  });

  if (invalid.length > 0) {
    return {
      status: "error",
      message: `Invalid email(s) provided (${invalid.length}). Must be in valid format (example: name@domain.com).`,
      records: [],
    };
  }

  const pageNumber = Number.isInteger(page) && page > 0 ? page - 1 : 0;
  const limit = Number.isInteger(perPage) && perPage > 0 ? perPage : 20;
  const from = pageNumber * limit;

  const apiKey = process.env.ELASTIC_SEARCH_API_KEY;
  const url = process.env.ELASTIC_SEARCH_URL;

  const queryBody = {
    query: {
      terms: {
        "email.keyword": trimmed,
      },
    },
    size: limit,
    from,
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

    if (hits.length > 0) {
      const result = await Promise.all(
        hits.map(async (hit) => {
          const person = hit._source;
          const companyId = person?.company_ref?.parent;

          if (companyId) {
            const companyData = await fetchCompanyDetails([companyId], apiKey, url);

            if (companyData && companyData[companyId]) {
              return {
                personal_emails: person.personal_emails,
                work_emails: person.work_emails,
                phone_numbers: person.phone_numbers,
                title: person.title,
                first_name: person.first_name,
                last_name: person.last_name,
                linkedin_url: person.linkedin_url,
                company: {
                  name: companyData[companyId]?.name || "",
                  domain: companyData[companyId]?.primary_domain || "",
                },
              };
            }
          }

          return {
            personal_emails: person.personal_emails,
            work_emails: person.work_emails,
            phone_numbers: person.phone_numbers,
            title: person.title,
            first_name: person.first_name,
            last_name: person.last_name,
            linkedin_url: person.linkedin_url,
            company: {
              _debug: {
                companyId,
                found: false,
                reason: !companyId ? "no_company_id" : "company_not_found",
              },
            },
          };
        })
      );

      const leadsCount = result.length;

      await deductLeadCredit(workspaceId, leadsCount);

      return {
        status: "success",
        records: result,
        credits: leadsCount,
        totalRecords: hits.length,
        currentPage: 1,
        per_page: hits.length,
      };
    } else {
      return {
        status: "error",
        message: "No records found for the given email",
        records: [],
        totalRecords: 0,
        credits: 0,
        currentPage: 1,
        per_page: 0,
      };
    }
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

export async function getEnrichment({ leadIds, workspaceId, type, page, perPage }) {
  if (!Array.isArray(leadIds) || leadIds.length === 0) {
    return {
      status: "error",
      message: "leadIds must be a non-empty array",
      records: [],
    };
  }

  try {
    switch (type) {
      case "linkedin":
        return await getEnrichmentByLinkedin({ leadIds, workspaceId, page, perPage });
      case "phone":
        return await getEnrichmentByPhone({ leadIds, workspaceId, page, perPage });
      case "domain":
        return await getLeadsEnrichmentByDomain({ leadIds, workspaceId, page, perPage });
      case "email":
        return await getEnrichmentByEmail({ leadIds, workspaceId, page, perPage });
      default:
        return { status: "error", message: `Unknown enrichment type: ${type}`, records: [] };
    }

  } catch (topErr) {
    return {
      status: "error",
      message: "Unexpected error while enriching leads",
      error: topErr?.message || topErr,
      records: [],
    };
  }
};

export const getWeeklyTimestamp = () => {
  const now = new Date();
  const day = now.getUTCDay();
  const daysUntilMonday = (day === 0) ? 1 : (8 - day); // Days until the next Monday
  const nextMonday = new Date(now.getTime() + daysUntilMonday * 24 * 60 * 60 * 1000);
  nextMonday.setUTCHours(0, 0, 0, 0);
  return nextMonday.getTime();
};

export async function addLeadUsage(amount, workspaceId) {
  const workspace = await WorkSpace.findById({ _id: workspaceId })
  return LeadsUsage.create({
    user: workspace?.createdBy,
    amount,
    workspaceId,
  });
};

export async function getVerifiedLead({ filteredParams, workspaceId }) {

  try {
    const email = filteredParams?.email;
    if (!email) {
      return { status: 'fail', message: 'No email provided' };
    }

    const emailVerificationCount = await getCountOfVerificationCredits(workspaceId);
    if (emailVerificationCount < 1) {
      return { status: 'fail', message: 'Insufficient People Verification Credits: Please add more credits' };
    }

    await deductVerificationCredit(workspaceId, 1);

    const existingEmailRecord = await VerifyLeads.findOne({ email }).select('-_id -createdAt -__v');
    if (existingEmailRecord) {
      return {
        status: 'success',
        records: existingEmailRecord,
      };
    }

    const verificationResult = await checkEmailStatusFromUseBouncer(email);

    if (verificationResult) {
      await saveRecords(verificationResult);

      return {
        status: 'success',
        records: verificationResult,
      };
    } else {
      return { status: 'fail', message: 'Verification failed or returned empty result' };
    }
  } catch (error) {
    if (error.response) {
      console.error("Response error:", error.response.status, error.response.data);
    } else if (error.request) {
      console.error("No response received:", error.request);
    } else {
      console.error("Request setup error:", error.message);
    }
    throw error;
  }
}

async function checkEmailStatusFromUseBouncer(email) {
  const apikey = process.env.USEBOUNCER_API_KEY;
  const url = `https://api.usebouncer.com/v1.1/email/verify?email=${encodeURIComponent(
    email
  )}`;
  // const url = `${process.env.LEAD_VALIDATION_BASE_URL}/verify/email?emails=${encodeURIComponent(
  //   email
  // )}`;
  const options = {
    method: "GET",
    headers: {
      "x-api-key": apikey,
      "Content-Type": "application/json",
    },
  };
  const response = await fetch(url, options);
  if (response.ok) {
    const result = await response.json();
    return result;
  } else {
    console.error("Error:", response.status, response.statusText);
    return null;
  }
}

async function deductVerificationCredit(workspaceId, emailCount = 1) {
  const workspace = await WorkSpace.findById(workspaceId);
  if (!workspace) {
    console.error("Workspace not found");
    return null;
  }

  await billingService.findUserPlanUsage(workspace);
  return billingService.updateUserUsage(workspace, {
    $inc: {
      bounceCredit: -emailCount
    }
  });
}

async function getCountOfVerificationCredits(workspaceId) {
  const workspace = await WorkSpace.findById(workspaceId);
  if (!workspace) {
    console.error("Workspace not found");
    return 0;
  }

  const workspaceCredits = await billingService.findUserPlanUsage(workspace);
  return workspaceCredits.bounceCredit;
}

async function saveRecords(records) {
  try {
    await VerifyLeads.insertMany(records);
    console.log(`${records.length} record(s) saved successfully!`);
  } catch (error) {
    console.error('Error saving records:', error.message);
  }
}
