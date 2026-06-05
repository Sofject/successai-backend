import * as utils from "../../common/utils/utils.js";

export async function extractQueryData(query, all_results, page_size, totalSelected, start, end, isCompany = false) {

  const excludeIndustries = [
    "Agriculture and Natural Resources",
    "Arts, Entertainment, and Recreation",
    "Business and Finance",
    "Communications and Media",
    "Construction and Real Estate",
    "Consumer Goods and Services",
    "Education and Training",
    "Engineering and Manufacturing",
    "Government and Public Administration",
    "Health and Human Services",
    "Hospitality and Tourism",
    "Human Resources and Staffing",
    "Information Technology and Services",
    "Law and Legal Services",
    "Manufacturing and Distribution",
    "Marketing and Advertising",
    "Nonprofit and Philanthropy",
    "Professional Services",
    "Science and Research",
    "Security and Defense",
    "Trade and Logistics",
    "Utilities and Energy",
    "Miscellaneous",
  ];

  const data = { query };
  let matchedSkills = [];
  let unmatchedSkills = [];

  if (data?.query?.skills) {
    const skillsResult = utils.processSkills(data.query.skills);
    matchedSkills = skillsResult.matchedSkills;
    unmatchedSkills = skillsResult.unmatchedSkills;
  }

  const qKeywordsValue = Array.isArray(data?.query?.name) && data.query.name.length > 0
    ? data.query.name.join(" ")
    : null;

  const qKeyExcludeKeywords = data?.query?.exclude_skills || null;

  const qKeyCompanyKeywordsValue = isCompany ? unmatchedSkills : data?.query?.company_keywords ?? null;
  const qKeyExcludeCompanyKeywords = data?.query?.exclude_company_keywords || null;

  // Company location filter
  const filterLocations = (locationArray) => {
    if (!locationArray || !Array.isArray(locationArray) || locationArray.length === 0) {
      return null;
    }
    
    const filtered = locationArray.filter(location => location !== "All Locations");
    return filtered.length > 0 ? filtered : null;
  };
  
  const qKeyCountryValue = filterLocations(data?.query?.geo);
  const qKeyStateValue = filterLocations(data?.query?.oGeo);
  const qKeyCityValue = filterLocations(data?.query?.cGeo);

  // Person location filter
  const qKeyPersonCountryValue = filterLocations(data?.query?.persongeo);
  const qKeyPersonStateValue = filterLocations(data?.query?.personoGeo);
  const qKeyPersonCityValue = filterLocations(data?.query?.personcGeo);

  // Exclude Company location filter
  const qKeyExcludeCountryValue = filterLocations(data?.query?.excludeGeo);
  const qKeyExcludeStateValue = filterLocations(data?.query?.excludeOGeo);
  const qKeyExcludeCityValue = filterLocations(data?.query?.excludeCGeo);

  // Exclude Person location filter
  const qKeyExcludePersonCountryValue = filterLocations(data?.query?.personexcludeGeo);
  const qKeyExcludePersonStateValue = filterLocations(data?.query?.personexcludeOGeo);
  const qKeyExcludePersonCityValue = filterLocations(data?.query?.personexcludeCGeo);

  const qKeyJobTitleValue =
    data?.query?.current_title && data.query.current_title.length > 0
      ? data?.query?.current_title.map((title) => title.replace(/^'+|'+$/g, ""))
      : null;

  const qKeyJobSchoolValue =
    data?.query?.school && data.query.school.length > 0
      ? data?.query?.school.map((title) => title.replace(/^'+|'+$/g, ""))
      : null;

  const qKeyJobManagementLevelsValue =
    data?.query?.management_levels && data.query.management_levels.length > 0
      ? data?.query?.management_levels.map((title) =>
        title.replace(/^'+|'+$/g, "")
      )
      : null;

  const qKeyJobDepartmentsValue = data?.query?.departments?.map((title) =>
    title
      .replace(/^'+|'+$/g, "") // Remove leading and trailing single quotes
      .toLowerCase()
      .replace(/[\/\\&\s]+/g, "_") // Replace /, \, &, and spaces with a single underscore
      .replace(/_+/g, "_") // Ensure multiple underscores become a single one
  ) || null;

  const qKeyIndustryValue =
    data?.query?.industry_name?.filter(
      (industry) => !excludeIndustries.includes(industry)
    ) && data.query.industry_name.length > 0
      ? data.query.industry_name.filter(
        (industry) => !excludeIndustries.includes(industry)
      )
      : [];

  const qKeyDomainValue =
    data?.query?.link && data.query.link.length > 0 ? data.query.link : null;

  const qKeyExcludeDomainValue = data?.query?.exclude_link?.length ? data.query.exclude_link : null;

  const qKeyEmployesValue =
    data?.query?.company_size && data?.query?.company_size?.length > 0
      ? data?.query?.company_size
      : null;

  const qKeyOrganizationIdValue =
    data?.query?.keyword && data?.query?.keyword?.length > 0
      ? data?.query?.keyword
      : null;

  const qKeyOrganizationEmployerIdValue =
    data?.query?.employer && data?.query?.employer?.length > 0
      ? data?.query?.employer
      : null;

  const qKeyIntentTopicValue =
    data?.query?.intentTopic?.filter((topic) => topic !== "All Topic") &&
      data.query.intentTopic.length > 0
      ? data?.query?.intentTopic?.filter((topic) => topic !== "All Topic")
      : null;

  const qKeyTechnologies = data?.query?.major?.map((title) => title.replace(/^'+|'+$/g, "")) || null;
  const skillsArray = isCompany ? [] : unmatchedSkills;
  // [qKeyKeywords];
  const matchedSkill = matchedSkills;

  // revenue
  const qKeywordsRevenue = data?.query?.revenue?.map((num) => parseFloat(num.trim())) || null;

  const qKeywordsIntentScore =
    data?.query?.intentScore && data.query.intentScore.length > 0
      ? data.query.intentScore
      : null;

  const qKeywordsyearsExperience =
    data?.query?.years_experience && data.query.years_experience.length > 0
      ? data.query.years_experience
      : null;

  const qKeyLanguage =
    data?.query?.language && data.query.language.length > 0
      ? data?.query?.language.map((languag) => languag.replace(/^'+|'+$/g, ""))
      : null;

  const qKeyMustLanguages = data?.query?.must_languages?.map((lang) => lang.replace(/^'+|'+$/g, "")) || null;

  const qCompanyNameValue =
    data?.query?.company_name && data.query.company_name.length > 0 ? data.query.company_name[0] : null;
  const qKeywordsLinkedInUrlValue =
      data?.query?.linkedin && data.query.linkedin.length > 0 ? data.query.linkedin : null;
  const qKeywordsExcludeLinkedInUrlValue =
    data?.query?.exclude_linkedin && data.query.exclude_linkedin.length > 0 ? data.query.exclude_linkedin : null;

  const qCompanyLinkedInUrlValue = 
    data?.query?.company_linkedin && data.query.company_linkedin.length > 0 ? data.query.company_linkedin : null;
  const qExcludeCompanyLinkedInUrlValue =
    data?.query?.exclude_company_linkedin && data.query.exclude_company_linkedin.length > 0 ? data.query.exclude_company_linkedin : null;
  
  const qKeyExcludeJobTitleValue =
    data?.query?.excludeCurrentTitle?.length
      ? data.query.excludeCurrentTitle.map(title => title.replace(/^'+|'+$/g, ""))
      : null;

  const qKeyExcludeIndustryValue =
    data?.query?.excludeIndustryName?.length
      ? data.query.excludeIndustryName
      : null;

  // funding range and date parameters
  const qKeyFundingRange = data?.query?.funding_range?.[0]?.split(',')?.map(num => parseFloat(num.trim())) ?? null;
  const qKeyFundingDate = data?.query?.funding_date?.[0]?.split(',')?.map(date => date.trim()) ?? null;

  // General search processing
  const qGeneralIncludeValue = data?.query?.general_include?.length > 0 
    ? data.query.general_include 
    : null;

  const qGeneralExcludeValue = data?.query?.general_exclude?.length > 0 
    ? data.query.general_exclude 
    : null;

  const qGeneralSearchTypes = data?.query?.general_search_types || { name: true, email: true, linkedin: false };

  const qKeyHasPhone = data?.query?.phone_exists === "phone exist" 
    ? true 
    : data?.query?.phone_exists === "phone doesn't exist" 
    ? false 
    : null;

  let qKeyIsKnown;


  if (!qKeyIsKnown && data?.query?._searchLabel && data?.query._searchLabel.length > 0) {
    const searchLabel = data?.query._searchLabel[0];

    if (searchLabel.includes('Known') || searchLabel.includes('Unknown')) {
      const isKnownType = searchLabel.toLowerCase().includes('unknown') ? 'unknown' : 'known';

      const optionsMatch = searchLabel.match(/\((.*?)\)/);
      let options = ['linkedin', 'phone', 'email'];

      if (optionsMatch) {
        const optionsStr = optionsMatch[1];
        options = optionsStr.split(',').map(opt => opt.trim().toLowerCase());
      }

      qKeyIsKnown = {
        type: isKnownType,
        options: options
      };
    }
  }
  
  return {
    name: qKeywordsValue,
    states: qKeyStateValue,
    locations: qKeyCountryValue,
    city: qKeyCityValue,
    person_locations: qKeyPersonCountryValue,
    person_states: qKeyPersonStateValue,
    person_city: qKeyPersonCityValue,
    titles: qKeyJobTitleValue,
    management_levels: qKeyJobManagementLevelsValue,
    departments: qKeyJobDepartmentsValue,
    intentScores: qKeywordsIntentScore,
    industries: qKeyIndustryValue,
    technologies: qKeyTechnologies,
    intentTopic: qKeyIntentTopicValue,
    company_domains: qKeyDomainValue || qKeyOrganizationEmployerIdValue || qKeyOrganizationIdValue,
    exclude_company_domains: qKeyExcludeDomainValue,
    employee_count: qKeyEmployesValue,
    annual_revenue: qKeywordsRevenue,
    total_funding: qKeywordsyearsExperience,
    intent: qKeyJobSchoolValue,
    languages: qKeyLanguage,
    must_languages: qKeyMustLanguages,
    companyName: qCompanyNameValue,
    linkedInUrl: qKeywordsLinkedInUrlValue,
    excludeLinkedInUrl: qKeywordsExcludeLinkedInUrlValue,
    companyLinkedInUrl: qCompanyLinkedInUrlValue,
    excludeCompanyLinkedInUrl: qExcludeCompanyLinkedInUrlValue,
    keywords: skillsArray,
    exclude_keywords: qKeyExcludeKeywords,
    company_keywords: qKeyCompanyKeywordsValue,
    exclude_company_keywords: qKeyExcludeCompanyKeywords,
    matchedSkill: matchedSkill,
    funding_range: qKeyFundingRange,
    funding_date: qKeyFundingDate,
    all_results: all_results,
    startFrom: page_size,
    per_page: totalSelected,
    start: start,
    end: end,
    excludeLocations: qKeyExcludeCountryValue,
    excludeCity: qKeyExcludeCityValue,
    excludeTitles: qKeyExcludeJobTitleValue,
    excludeIndustries: qKeyExcludeIndustryValue,
    excludeStates: qKeyExcludeStateValue,
    excludePersonLocations: qKeyExcludePersonCountryValue,
    excludePersonStates: qKeyExcludePersonStateValue,
    excludePersonCity: qKeyExcludePersonCityValue,
    general_include: qGeneralIncludeValue,
    general_exclude: qGeneralExcludeValue,
    general_search_types: qGeneralSearchTypes,
    phone_exists: qKeyHasPhone,
    isKnown: qKeyIsKnown
  };
}