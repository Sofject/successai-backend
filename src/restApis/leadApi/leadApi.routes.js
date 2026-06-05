import express from 'express';
import perSecondLimiter from '../../common/middleware/rateLimit.js';
import authenticateApiKey from '../../common/middleware/authenticateApiKey.js';
import { validateSearchLeads, validateSearchComapnyLeads, validateLeadVerification, validateEnrichment } from './leadApi.validator.js';
import * as leadApiController from "./leadApi.controller.js";

const router = express.Router();

/**
 * @swagger
 * tags:
 *   - name: Contacts API
 *     description: The People endpoints allow you to interact with people by providing a combination of search parameters.
 * 
 * /v1/mixed_people/search:
 *   post:
 *     tags:
 *       - Contacts API
 *     summary: People Search
 *     description: |
 *       This endpoint searches for People. Newer plans utilizing Export Credits will be deducting 1 export credit when calling this endpoint.
 *       
 *       ### Search Parameters Table
 *       | Parameter | Description | Example |
 *       |-----------|-------------|----------|
 *       | name (optional) | Full name of the people for exact match or fuzzy search | "John Smith" |
 *       | locations (optional) | List of countries to include (e.g., target audience regions) | ["United States", "Germany", "Australia"] |
 *       | cities (optional) | List of specific cities where the people is located | ["San Francisco", "Berlin", "Sydney"] |
 *       | states (optional) | List of specific states or provinces | ["California", "Bavaria", "New South Wales"] |
 *       | excludeCountries (optional) | Countries to exclude from results | ["China", "Russia"] |
 *       | excludeCity (optional) | Cities to exclude from results | ["Beijing", "Moscow"] |
 *       | excludeStates (optional) | States to exclude from results | ["Sichuan", "Moscow Oblast"] |
 *       | titles (optional) | Job titles to include (matches any of the given titles) | ["Software Engineer", "Product Manager"] |
 *       | excludeTitles (optional) | Job titles to exclude (filters out any matches) | ["Intern", "Contractor"] |
 *       | industries (optional) | Industry categories to include (e.g., sectors like fintech, energy) | ["Fintech", "Renewable Energy"] |
 *       | excludeIndustries (optional) | Industry categories to exclude | ["Fishery", "Tobacco"] |
 *       | technologies (optional) | Technologies/tools the people is associated with | ["TypeScript", "AWS", "React"] |
 *       | companyDomains (optional) | Company domain names to include (newline-separated) | ["google.com\nmicrosoft.com"] |
 *       | linkedinUrl (optional) | Person's LinkedIn profile url | ["https://www.linkedin.com/in/john-doe-123456789/"] |
 *       | excludeCompanyDomains (optional) | Company domains to exclude (newline-separated) | Example: ["facebook.com\ntwitter.com"] |
 *       | employeeCount (optional) | Company size ranges (in employees). Can be single values or ranges like "1,10" | ['1', '10'] or ['1,10', '50,100'] |
 *       | annualRevenue (optional) | Filter by company's estimated annual revenue (in USD) | ['5000000'] |
 *       | totalFunding (optional) | Total company funding received (in USD) | ['10000'] |
 *       | keywords (optional) | Relevant keywords found in job titles, bios, etc | ["blockchain", "AI", "cybersecurity"] |
 *       | excludeKeywords (optional) | Keywords to exclude from matched people | ["retail", "fast food"] |
 *       | intents (optional) | Buyer intent categories such as business interests or niche markets | ["agritech", "airquality"] |
 *       | intentTopics (optional) | Subtopics within an intent category (e.g., areas of focus) | ["botany", "cellular agriculture"] |
 *       | intentScores (optional) | People intent level toward a topic (prioritized as "high", "medium", "low") | ["high", "medium", "low"] |
 *       | matchMode (optional) | Controls how filters are applied. Use `all` (default) to require all filters to match, or `any` to return results if any filter matches | "all" or "any" |
 *       | page | Page number for paginated results | 1 |
 *       | perPage | An integer to load perPage results on a page. Should be in inclusive range [1, 100] | 25 |
 *     security:
 *       - ApiKeyAuth: []
 *     parameters:
 *       - name: x-api-key
 *         in: header
 *         required: true
 *         description: Your API key.
 *         schema:
 *           type: string
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               searchParams:
 *                 type: object
 *                 properties:
 *                   name:
 *                     type: string
 *                     description: The full name of the people.
 *                   locations:
 *                     type: array
 *                     items:
 *                       type: string
 *                     description: Countries of the people.
 *                     default: []
 *                   excludeLocations:
 *                     type: array
 *                     items:
 *                       type: string
 *                     description: Exclude countries of the people.
 *                     default: []
 *                   cities:
 *                     type: array
 *                     items:
 *                       type: string
 *                     description: Cities where the people is located.
 *                     default: []
 *                   excludeCity:
 *                     type: array
 *                     items:
 *                       type: string
 *                     description: Exclude cities of the people.
 *                     default: []
 *                   states:
 *                     type: array
 *                     items:
 *                       type: string
 *                     description: States where the people is located.
 *                     default: []
 *                   excludeKeywords:
 *                     type: array
 *                     items:
 *                       type: string
 *                     description: Exclude keywords from the search.
 *                     default: []
 *                   excludeTitles:
 *                     type: array
 *                     items:
 *                       type: string
 *                     description: Exclude job titles from the search.
 *                     default: []
 *                   excludeIndustries:
 *                     type: array
 *                     items:
 *                       type: string
 *                     description: Exclude industries from the search.
 *                     default: []
 *                   excludeDomain:
 *                     type: array
 *                     items:
 *                       type: string
 *                     description: Exclude company domains from the search.
 *                     default: []
 *                   excludeStates:
 *                     type: array
 *                     items:
 *                       type: string
 *                     description: Exclude states from the search.
 *                     default: []
 *                   titles:
 *                     type: array
 *                     items:
 *                       type: string
 *                     description: Job titles of the people.
 *                     default: []
 *                   industries:
 *                     type: array
 *                     items:
 *                       type: string
 *                     description: Industries the people is involved in.
 *                     default: []
 *                   intents:
 *                     type: array
 *                     items:
 *                       type: string
 *                     description: Buyer intent categories.
 *                     default: []
 *                   intentTopics:
 *                     type: array
 *                     items:
 *                       type: string
 *                     description: Intent topics or subtopics.
 *                     default: []
 *                   intentScores:
 *                     type: array
 *                     items:
 *                       type: string
 *                     description: Intent score levels (high, medium, low).
 *                     default: []
 *                   technologies:
 *                     type: array
 *                     items:
 *                       type: string
 *                     description: Technologies used by the people.
 *                     default: []
 *                   companyDomains:
 *                     type: array
 *                     items:
 *                       type: string
 *                     description: Company domains associated with the people.
 *                     default: []
 *                   linkedinUrl:
 *                     type: array
 *                     items:
 *                       type: string
 *                     description: LinkedIn profile URLs.
 *                     default: []
 *                   keywords:
 *                     type: array
 *                     items:
 *                       type: string
 *                     description: Keywords for people search.
 *                     default: []
 *                   employeeCount:
 *                     type: array
 *                     items:
 *                       type: string
 *                     description: The range of employee count (e.g. ['1', '10']).
 *                     default: []
 *                   annualRevenue:
 *                     type: array
 *                     items:
 *                       type: string
 *                     description: Range of annual revenue (e.g. ['5000000']).
 *                     default: []
 *                   totalFunding:
 *                     type: array
 *                     items:
 *                       type: string
 *                     description: Total funding range (e.g. ['10000']).
 *                     default: []
 *                   matchMode:
 *                     type: string
 *                     description: >
 *                       Controls how filters are applied:
 *                       - `all`: All filters must match (default behavior)
 *                       - `any`: At least one filter must match
 *                     default: "all"
 *                   page:
 *                     type: integer
 *                     description: The page number for pagination.
 *                     example: 1
 *                   perPage:
 *                     type: integer
 *                     description: Number of results per page (1-100).
 *                     example: 25
 *                 required:
 *                   - page
 *                   - perPage
 *             required:
 *               - searchParams
 *             example:
 *               searchParams:
 *                 name: ""
 *                 locations: []
 *                 excludeLocations: []
 *                 cities: []
 *                 excludeKeywords: []
 *                 excludeTitles: []
 *                 excludeIndustries: []
 *                 excludeDomain: []
 *                 excludeCity: []
 *                 excludeStates: []
 *                 states: []  
 *                 titles: []
 *                 industries: []
 *                 technologies: []
 *                 companyDomains: []
 *                 linkedinUrl: []
 *                 employeeCount: []
 *                 annualRevenue: []
 *                 totalFunding: []
 *                 keywords: []
 *                 intents: []
 *                 intentTopics: []
 *                 intentScores: [] 
 *                 matchMode: "all"
 *                 page: 1
 *                 perPage: 25
 *     responses:
 *       200:
 *         description: Successfully retrieved people search results.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status:
 *                   type: string
 *                   example: "success"
 *                 success:
 *                   type: boolean
 *                   example: true
 *                 message:
 *                   type: string
 *                   example: "People data fetched successfully"
 *                 data:
 *                   type: object
 *                   properties:
 *                     data:
 *                       type: array
 *                       description: Array of people matching the search criteria.
 *                       items:
 *                         type: object
 *                         properties:
 *                           id:
 *                             type: string
 *                             description: The unique identifier of the person.
 *                             example: "68f932bdb26348d792d36587"
 *                           first_name:
 *                             type: string
 *                             description: The first name of the person.
 *                             example: "Cheryl"
 *                           last_name:
 *                             type: string
 *                             description: The last name of the person.
 *                             example: "Govender"
 *                           name:
 *                             type: string
 *                             description: The full name of the person.
 *                             example: "Cheryl Govender"
 *                           title:
 *                             type: string
 *                             description: The job title of the person.
 *                             example: "Forensic Investigator"
 *                           headline:
 *                             type: string
 *                             description: The professional headline.
 *                             example: "Forensic Investigator"
 *                           seniority:
 *                             type: string
 *                             description: The seniority level.
 *                             example: "Staff"
 *                           email:
 *                             type: string
 *                             format: email
 *                             description: The email address of the person.
 *                             example: "cgovender@siu.org.za"
 *                           email_status:
 *                             type: string
 *                             description: The email verification status.
 *                             example: "Valid (Esp)"
 *                           professional_emails:
 *                             type: array
 *                             items:
 *                               type: string
 *                             description: List of professional email addresses.
 *                             example: ["cgovender@siu.org.za"]
 *                           work_emails:
 *                             type: string
 *                             description: Work email address.
 *                             example: "cgovender@siu.org.za"
 *                           linkedin_url:
 *                             type: string
 *                             description: LinkedIn profile URL.
 *                             example: "linkedin.com/in/cheryl-govender-88390646"
 *                           country:
 *                             type: string
 *                             nullable: true
 *                             description: Country of the person.
 *                           city:
 *                             type: string
 *                             description: City of the person.
 *                             example: "Washington"
 *                           state:
 *                             type: string
 *                             description: State of the person.
 *                             example: "District Of Columbia"
 *                           company_id:
 *                             type: string
 *                             description: Company domain identifier.
 *                             example: "siu.org.za"
 *                           company_ref:
 *                             type: object
 *                             properties:
 *                               parent:
 *                                 type: string
 *                               name:
 *                                 type: string
 *                           createdAt:
 *                             type: integer
 *                             description: Record creation timestamp.
 *                             example: 1765970163412
 *                           updatedAt:
 *                             type: integer
 *                             description: Record update timestamp.
 *                             example: 1640908800000
 *                           organization:
 *                             type: object
 *                             description: Organization details.
 *                             properties:
 *                               name:
 *                                 type: string
 *                                 description: The name of the organization.
 *                                 example: "Siu Carbondale"
 *                               company_id:
 *                                 type: string
 *                                 example: "siu.org.za"
 *                               primary_domain:
 *                                 type: string
 *                                 example: "siu.org.za"
 *                               website_url:
 *                                 type: string
 *                                 format: url
 *                                 description: The organization's website URL.
 *                                 example: "siu.org.za"
 *                               linkedin_url:
 *                                 type: string
 *                                 example: "linkedin.com/company/siu-carbondale"
 *                               industry:
 *                                 type: string
 *                                 description: The industry of the organization.
 *                                 example: "Law Enforcement"
 *                               industries:
 *                                 type: array
 *                                 items:
 *                                   type: string
 *                                 example: ["Law Enforcement"]
 *                               short_description:
 *                                 type: string
 *                                 description: Brief description of the organization.
 *                               country:
 *                                 type: string
 *                                 description: Country of the organization.
 *                                 example: "US"
 *                               city:
 *                                 type: string
 *                                 example: "Carbondale"
 *                               state:
 *                                 type: string
 *                                 example: "IL"
 *                               street_address:
 *                                 type: string
 *                                 example: "819 S Illinois Ave"
 *                               raw_address:
 *                                 type: string
 *                                 example: "819 S Illinois Ave"
 *                               company_ref:
 *                                 type: object
 *                                 properties:
 *                                   name:
 *                                     type: string
 *                                     example: "company"
 *                     totalRecords:
 *                       type: integer
 *                       description: Total number of records matching the search criteria.
 *                       example: 63668231
 *                     currentPage:
 *                       type: integer
 *                       description: Current page number (0-indexed).
 *                       example: 0
 *                     credits:
 *                       type: integer
 *                       description: Number of export credits used for this search.
 *                       example: 1
 *                     searchAfter:
 *                       type: string
 *                       nullable: true
 *                       description: Cursor for pagination (used for deep pagination).
 *                       example: null
 *                     perPage:
 *                       type: integer
 *                       description: Number of results returned per page.
 *                       example: 1
 *       400:
 *         description: Bad Request - Invalid search parameters.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status:
 *                   type: string
 *                   example: "error"
 *                 success:
 *                   type: boolean
 *                   example: false
 *                 message:
 *                   type: string
 *                   example: "Invalid search parameters"
 *       401:
 *         description: Unauthorized - Authentication failed
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status:
 *                   type: string
 *                   example: "error"
 *                 success:
 *                   type: boolean
 *                   example: false
 *                 message:
 *                   type: string
 *                   example: "ERR_AUTH_FAILED"
 *       404:
 *         description: Not Found - No people found matching the criteria.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status:
 *                   type: string
 *                   example: "error"
 *                 success:
 *                   type: boolean
 *                   example: false
 *                 message:
 *                   type: string
 *                   example: "Failed to retrieve people"
 *       500:
 *         description: Internal Server Error
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status:
 *                   type: string
 *                   example: "error"
 *                 success:
 *                   type: boolean
 *                   example: false
 *                 message:
 *                   type: string
 *                   example: "People cannot be shown"
 */

router.post('/search', [authenticateApiKey, validateSearchLeads, perSecondLimiter], leadApiController.getFilterLead);

/**
 * @swagger
 * tags:
 *   - name: Contacts API
 *     description: The lead endpoints allow you to interact with leads by providing a combination of search parameters.
 * 
 * /v1/company/find:
 *   post:
 *     tags:
 *       - Contacts API
 *     summary: Company Search
 *     description: |
 *       This endpoint searches for organizations. Newer plans utilizing Export Credits will be deducting 1 export credit when calling this endpoint.
 *       
 *       ### Search Parameters Table
 *       | Parameter        | Description                                                            | Example                  |
 *       |-----------------|---------------------------------------------------------------------|--------------------------|
 *       | locations       | List of countries or regions to find companies located in               | ["United States", "Germany", "Russia"]          |
 *       | companyKeywords| Keywords found in company names, bios, descriptions, or tags            | ["aws", "cloud"]                  |
 *       | domainNames     | Filter companies by domain name(s) (e.g., corporate websites)           | ["amroodlabs.com", "example.com"]       |
 *       | technologies    | Technologies the company uses, such as tools, stacks, or infrastructure | ["JavaScript", "Kubernetes"]           |
 *       | industryNames   | Target industries where companies operate                               | ["Accounting", "Information Technology"]           |
 *       | annualRevenue  | Minimum and maximum company revenue in USD (can be partial range)       | [1000, 1222]            |
 *       | linkedinUrl (optional) | Person's LinkedIn profile url | ["https://www.linkedin.com/in/john-doe-123456789/"] |
 *       | employees       | Employee count range as a string, using comma for bounds                | "1, 10"                  |
 *       | orgName         | Company name for fuzzy or exact search                                  | "amrood labs"            |
 *       | startFrom       | An integer that allows you to paginate through the results              | 1                        |
 *       | perPage        | An integer to load perPage results on a page. Should be in inclusive range [1, 100] | 25     |
 *     security:
 *       - ApiKeyAuth: []
 *     parameters:
 *       - name: x-api-key
 *         in: header
 *         required: true
 *         description: Your API key.
 *         schema:
 *           type: string
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               searchParams:
 *                 type: object
 *                 properties:
 *                   locations: 
 *                     type: array
 *                     items:
 *                       type: string
 *                     description: List of countries or regions.
 *                     default: []
 *                   companyKeywords:
 *                     type: array
 *                     items:
 *                       type: string
 *                     description: Keywords for company search.
 *                     default: []
 *                   domainNames:
 *                     type: array
 *                     items:
 *                       type: string
 *                     description: Company domain names to filter by.
 *                     default: []
 *                   technologies:
 *                     type: array
 *                     items:
 *                       type: string
 *                     description: Technologies used by the company.
 *                     default: []
 *                   industryNames:
 *                     type: array
 *                     items:
 *                       type: string
 *                     description: Industry names to filter by.
 *                     default: []
 *                   annualRevenue:
 *                     type: array
 *                     items:
 *                       type: number
 *                     description: Annual revenue range.
 *                     default: []
 *                   linkedinUrl:
 *                     type: array
 *                     items:
 *                       type: string
 *                     description: Company LinkedIn profile URLs to filter by.
 *                     default: []
 *                   employees:
 *                     type: array
 *                     items:
 *                       type: string
 *                     description: Employee count range.
 *                     default: ["",""]
 *                   orgName:
 *                     type: string
 *                     description: Company name for search.
 *                     default: ""
 *                   startFrom:
 *                     type: integer
 *                     minimum: 1
 *                     default: 1
 *                     description: Page number for pagination.
 *                   perPage:
 *                     type: integer
 *                     minimum: 1
 *                     maximum: 100
 *                     default: 25
 *                     description: Number of results per page (1-100).
 *             required:
 *               - searchParams
 *             example:
 *               searchParams:
 *                 locations: []
 *                 companyKeywords: []
 *                 domainNames: []
 *                 technologies: []
 *                 industryNames: []
 *                 annualRevenue: []
 *                 linkedinUrl: []
 *                 employees: ["",""]
 *                 orgName: ""
 *                 startFrom: 1
 *                 perPage: 25
 *     responses:
 *       200:
 *         description: Successfully retrieved company search results.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status:
 *                   type: string
 *                   example: "success"
 *                 success:
 *                   type: boolean
 *                   example: true
 *                 message:
 *                   type: string
 *                   example: "Company data fetched successfully"
 *                 data:
 *                   type: object
 *                   properties:
 *                     data:
 *                       type: array
 *                       description: Array of people working at companies matching the search criteria.
 *                       items:
 *                         type: object
 *                         properties:
 *                           id:
 *                             type: string
 *                             description: The unique identifier of the person.
 *                             example: "68f9974bb26348d79236cf21"
 *                           first_name:
 *                             type: string
 *                             description: The first name of the person.
 *                             example: "Jonathan"
 *                           last_name:
 *                             type: string
 *                             description: The last name of the person.
 *                             example: "Flemming"
 *                           name:
 *                             type: string
 *                             description: The full name of the person.
 *                             example: "Jonathan Flemming"
 *                           title:
 *                             type: string
 *                             description: The job title of the person.
 *                             example: "Server/Bartender"
 *                           headline:
 *                             type: string
 *                             description: The professional headline.
 *                             example: "Server/Bartender"
 *                           seniority:
 *                             type: string
 *                             description: The seniority level.
 *                             example: "Staff"
 *                           email_status:
 *                             type: string
 *                             nullable: true
 *                             description: The email verification status.
 *                           linkedin_url:
 *                             type: string
 *                             description: LinkedIn profile URL.
 *                             example: "linkedin.com/in/jonathan-flemming-447b64159"
 *                           country:
 *                             type: string
 *                             description: Country of the person.
 *                             example: "US"
 *                           city:
 *                             type: string
 *                             description: City of the person.
 *                             example: "Middletown"
 *                           state:
 *                             type: string
 *                             description: State of the person.
 *                             example: "NY"
 *                           company_id:
 *                             type: string
 *                             description: Company domain identifier.
 *                             example: "rubytuesday.com"
 *                           company_ref:
 *                             type: object
 *                             properties:
 *                               parent:
 *                                 type: string
 *                                 example: "rubytuesday.com"
 *                               name:
 *                                 type: string
 *                                 example: "person"
 *                           phone_numbers:
 *                             type: array
 *                             description: List of phone numbers.
 *                             items:
 *                               type: object
 *                               properties:
 *                                 sanitized_number:
 *                                   type: string
 *                                   example: "+18458313938"
 *                                 raw_number:
 *                                   type: string
 *                                   example: "+18458313938"
 *                                 position:
 *                                   type: integer
 *                                   example: 0
 *                                 type:
 *                                   type: string
 *                                   example: "direct"
 *                                 status:
 *                                   type: string
 *                                   example: "unknown"
 *                           employment_history:
 *                             type: array
 *                             description: Employment history of the person.
 *                             items:
 *                               type: object
 *                               properties:
 *                                 id:
 *                                   type: string
 *                                   example: "work_0"
 *                                 organization_name:
 *                                   type: string
 *                                   example: "Ruby Tuesday"
 *                                 title:
 *                                   type: string
 *                                   example: "Server/bartender"
 *                           createdAt:
 *                             type: integer
 *                             description: Record creation timestamp.
 *                             example: 1765967275099
 *                           updatedAt:
 *                             type: integer
 *                             description: Record update timestamp.
 *                             example: 1751068800000
 *                     totalRecords:
 *                       type: integer
 *                       description: Total number of records matching the search criteria.
 *                       example: 120440607
 *                     currentPage:
 *                       type: integer
 *                       description: Current page number.
 *                       example: 1
 *                     credits:
 *                       type: integer
 *                       description: Number of export credits used for this search.
 *                       example: 1
 *                     perPage:
 *                       type: integer
 *                       description: Number of results returned per page.
 *                       example: 1
 *       400:
 *         description: Bad Request - Invalid search parameters.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status:
 *                   type: string
 *                   example: "error"
 *                 success:
 *                   type: boolean
 *                   example: false
 *                 message:
 *                   type: string
 *                   example: "Invalid search parameters"
 *       401:
 *         description: Unauthorized - Authentication failed
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status:
 *                   type: string
 *                   example: "error"
 *                 success:
 *                   type: boolean
 *                   example: false
 *                 message:
 *                   type: string
 *                   example: "ERR_AUTH_FAILED"
 *       404:
 *         description: Not Found - No companies found matching the criteria.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status:
 *                   type: string
 *                   example: "error"
 *                 success:
 *                   type: boolean
 *                   example: false
 *                 message:
 *                   type: string
 *                   example: "Failed to retrieve leads"
 *       500:
 *         description: Internal Server Error
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status:
 *                   type: string
 *                   example: "error"
 *                 success:
 *                   type: boolean
 *                   example: false
 *                 message:
 *                   type: string
 *                   example: "Leads cannot be shown"
 */
router.post('/find', [authenticateApiKey, validateSearchComapnyLeads, perSecondLimiter], leadApiController.getFilterCompany);

/**
 * @swagger
 * tags:
 *   - name: Contacts API
 *     description: The people endpoints allow you to verify a single people by providing an email address.
 * 
 * /v1/people_verification/verify:
 *   post:
 *     tags:
 *       - Contacts API
 *     summary: People Verification
 *     description: |
 *       This endpoint verifies a single person's email address and returns deliverability status, domain information, and toxicity score.
 *     security:
 *       - ApiKeyAuth: []
 *     parameters:
 *       - name: x-api-key
 *         in: header
 *         required: true
 *         description: Your API key.
 *         schema:
 *           type: string
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               email:
 *                 type: string
 *                 format: email
 *                 example: "example@example.com"
 *                 description: The email address to verify.
 *             required:
 *               - email
 *     responses:
 *       200:
 *         description: Successfully verified the email address.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status:
 *                   type: string
 *                   example: "success"
 *                 success:
 *                   type: boolean
 *                   example: true
 *                 message:
 *                   type: string
 *                   example: "Verified leads data fetched successfully"
 *                 data:
 *                   type: object
 *                   properties:
 *                     email:
 *                       type: string
 *                       format: email
 *                       description: The verified email address.
 *                       example: "john.doe@company.com"
 *                     status:
 *                       type: string
 *                       description: Verification status of the email.
 *                       enum: [deliverable, undeliverable, risky, unknown]
 *                       example: "deliverable"
 *                     reason:
 *                       type: string
 *                       description: Reason for the verification status.
 *                       example: "acceptedEmail"
 *                     domain:
 *                       type: object
 *                       description: Information about the email domain.
 *                       properties:
 *                         name:
 *                           type: string
 *                           description: The domain name.
 *                           example: "company.com"
 *                         acceptAll:
 *                           type: string
 *                           description: Whether the domain accepts all emails.
 *                           enum: [yes, no, unknown]
 *                           example: "no"
 *                         disposable:
 *                           type: string
 *                           description: Whether the domain is a disposable email service.
 *                           enum: [yes, no]
 *                           example: "no"
 *                         free:
 *                           type: string
 *                           description: Whether the domain is a free email provider.
 *                           enum: [yes, no]
 *                           example: "no"
 *                     account:
 *                       type: object
 *                       description: Account details associated with the email address.
 *                       properties:
 *                         role:
 *                           type: string
 *                           description: Whether the email is a role-based address (e.g., info@, support@).
 *                           enum: [yes, no]
 *                           example: "no"
 *                         disabled:
 *                           type: string
 *                           description: Whether the email account is disabled.
 *                           enum: [yes, no, unknown]
 *                           example: "no"
 *                         fullMailbox:
 *                           type: string
 *                           description: Whether the mailbox is full.
 *                           enum: [yes, no, unknown]
 *                           example: "no"
 *                     dns:
 *                       type: object
 *                       description: DNS details for the email domain.
 *                       properties:
 *                         type:
 *                           type: string
 *                           description: DNS record type.
 *                           example: "MX"
 *                         record:
 *                           type: string
 *                           description: DNS record value.
 *                           example: "mail.company.com."
 *                     provider:
 *                       type: string
 *                       description: Email service provider.
 *                       example: "google.com"
 *                     retryAfter:
 *                       type: string
 *                       format: date-time
 *                       description: Timestamp indicating when to retry verification if status is unknown.
 *                       example: "2026-01-16T05:20:00.011Z"
 *                     toxic:
 *                       type: string
 *                       description: Whether the email is considered toxic.
 *                       enum: [yes, no, unknown]
 *                       example: "no"
 *                     toxicity:
 *                       type: number
 *                       description: Toxicity score (0-100).
 *                       example: 5
 *                     catchAll:
 *                       type: boolean
 *                       description: Whether the domain is configured as catch-all.
 *                       example: false
 *                     disposable:
 *                       type: boolean
 *                       description: Whether the email is from a disposable service.
 *                       example: false
 *                     free:
 *                       type: boolean
 *                       description: Whether the email is from a free provider.
 *                       example: false
 *       400:
 *         description: Bad Request - Invalid email format or missing required field.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status:
 *                   type: string
 *                   example: "error"
 *                 success:
 *                   type: boolean
 *                   example: false
 *                 message:
 *                   type: string
 *                   example: "Invalid email address"
 *       401:
 *         description: Unauthorized - Authentication failed
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status:
 *                   type: string
 *                   example: "error"
 *                 success:
 *                   type: boolean
 *                   example: false
 *                 message:
 *                   type: string
 *                   example: "ERR_AUTH_FAILED"
 *       404:
 *         description: Not Found - Unable to verify the email.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status:
 *                   type: string
 *                   example: "error"
 *                 success:
 *                   type: boolean
 *                   example: false
 *                 message:
 *                   type: string
 *                   example: "Failed to retrieve people"
 *       500:
 *         description: Internal Server Error
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status:
 *                   type: string
 *                   example: "error"
 *                 success:
 *                   type: boolean
 *                   example: false
 *                 message:
 *                   type: string
 *                   example: "People cannot be shown"
 */

router.post('/verify', [authenticateApiKey, validateLeadVerification, perSecondLimiter], leadApiController.getVerifyLeads);

/**
 * @swagger
 * tags:
 *   - name: Contacts API
 *     description: The people endpoints allow you to interact with people by providing a combination of search parameters.
 *
 * /v1/people_enrichment/peopleEnrichment:
 *   post:
 *     tags:
 *       - Contacts API
 *     summary: People Enrichment
 *     description: Retrieve enriched data for a person using their email address, including professional details, contact information, and organization data.
 *     security:
 *       - ApiKeyAuth: []
 *     parameters:
 *       - name: x-api-key
 *         in: header
 *         required: true
 *         description: Your API key.
 *         schema:
 *           type: string
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               email:
 *                 type: string
 *                 format: email
 *                 description: The email address to enrich.
 *                 example: "john.doe@company.com"
 *             required:
 *               - email
 *     responses:
 *       200:
 *         description: Successfully retrieved enriched people data.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status:
 *                   type: string
 *                   example: "success"
 *                 success:
 *                   type: boolean
 *                   example: true
 *                 message:
 *                   type: string
 *                   example: "Lead enrichment data fetched successfully"
 *                 data:
 *                   type: array
 *                   description: Array of enriched person records.
 *                   items:
 *                     type: object
 *                     properties:
 *                       id:
 *                         type: string
 *                         description: The unique identifier of the person.
 *                         example: "abc123def456ghi789jkl012"
 *                       first_name:
 *                         type: string
 *                         description: The first name of the person.
 *                         example: "John"
 *                       last_name:
 *                         type: string
 *                         description: The last name of the person.
 *                         example: "Smith"
 *                       name:
 *                         type: string
 *                         description: The full name of the person.
 *                         example: "John Smith"
 *                       title:
 *                         type: string
 *                         description: The job title of the person.
 *                         example: "Senior Software Engineer"
 *                       headline:
 *                         type: string
 *                         description: The professional headline.
 *                         example: "Senior Software Engineer"
 *                       seniority:
 *                         type: string
 *                         description: The seniority level.
 *                         example: "Senior"
 *                       email:
 *                         type: string
 *                         format: email
 *                         description: The email address of the person.
 *                         example: "john.smith@techcorp.com"
 *                       email_status:
 *                         type: string
 *                         description: The email verification status.
 *                         example: "Valid (Esp)"
 *                       professional_emails:
 *                         type: array
 *                         items:
 *                           type: string
 *                         description: List of professional email addresses.
 *                         example: ["john.smith@techcorp.com"]
 *                       work_emails:
 *                         type: string
 *                         description: Work email address.
 *                         example: "john.smith@techcorp.com"
 *                       linkedin_url:
 *                         type: string
 *                         description: LinkedIn profile URL.
 *                         example: "linkedin.com/in/john-smith-123456"
 *                       country:
 *                         type: string
 *                         nullable: true
 *                         description: Country of the person.
 *                         example: "United States"
 *                       city:
 *                         type: string
 *                         description: City of the person.
 *                         example: "San Francisco"
 *                       state:
 *                         type: string
 *                         description: State of the person.
 *                         example: "California"
 *                       company_id:
 *                         type: string
 *                         description: Company domain identifier.
 *                         example: "techcorp.com"
 *                       company_ref:
 *                         type: object
 *                         properties:
 *                           parent:
 *                             type: string
 *                             example: "techcorp.com"
 *                           name:
 *                             type: string
 *                             example: "person"
 *                       createdAt:
 *                         type: integer
 *                         description: Record creation timestamp.
 *                         example: 1765970163412
 *                       updatedAt:
 *                         type: integer
 *                         description: Record update timestamp.
 *                         example: 1640908800000
 *                       organization:
 *                         type: object
 *                         description: Organization details. May contain debug information if organization data is not found.
 *                         properties:
 *                           _debug:
 *                             type: object
 *                             description: Debug information (present when organization data is not found).
 *                             properties:
 *                               companyId:
 *                                 type: string
 *                                 example: "techcorp.com"
 *                               found:
 *                                 type: boolean
 *                                 example: false
 *                               reason:
 *                                 type: string
 *                                 example: "company_not_found"
 *       400:
 *         description: Bad Request - Invalid or missing email address.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status:
 *                   type: string
 *                   example: "error"
 *                 success:
 *                   type: boolean
 *                   example: false
 *                 message:
 *                   type: string
 *                   example: "Invalid email address"
 *       401:
 *         description: Unauthorized - Authentication failed
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status:
 *                   type: string
 *                   example: "error"
 *                 success:
 *                   type: boolean
 *                   example: false
 *                 message:
 *                   type: string
 *                   example: "ERR_AUTH_FAILED"
 *       404:
 *         description: Not Found - No person found with the provided email.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status:
 *                   type: string
 *                   example: "error"
 *                 success:
 *                   type: boolean
 *                   example: false
 *                 message:
 *                   type: string
 *                   example: "Failed to retrieve people"
 *       500:
 *         description: Internal Server Error
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status:
 *                   type: string
 *                   example: "error"
 *                 success:
 *                   type: boolean
 *                   example: false
 *                 message:
 *                   type: string
 *                   example: "People cannot be shown"
 */

router.post('/peopleEnrichment', [authenticateApiKey, validateLeadVerification, perSecondLimiter], leadApiController.getLeadsEnrichment);

/**
 * @swagger
 * tags:
 *   - name: Contacts API
 *     description: The people endpoints allow you to interact with people by providing a combination of search parameters.
 *
 * /v1/enrich/by-details:
 *   post:
 *     tags:
 *       - Contacts API
 *     summary: Enrichment By LinkedIn URL, Email, Phone, Domain
 *     description: Retrieve enriched contact data for people using LinkedIn URLs, email addresses, phone numbers, or company domains. Returns work emails, personal emails, phone numbers, job titles, and company information.
 *     security:
 *       - ApiKeyAuth: []
 *     parameters:
 *       - name: x-api-key
 *         in: header
 *         required: true
 *         description: Your API key.
 *         schema:
 *           type: string
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               leadIds:
 *                 type: array
 *                 items:
 *                   type: string
 *                 description: A list of identifiers (LinkedIn URLs, emails, phone numbers, or domains) to enrich.
 *                 example: ["linkedin.com/in/john-smith-123456", "jane.doe@company.com"]
 *               type:
 *                 type: string
 *                 description: The type of identifier provided in leadIds.
 *                 enum: [linkedin, phone, domain, email]
 *                 example: "linkedin"
 *               page:
 *                 type: integer
 *                 description: The page number for pagination.
 *                 example: 1
 *               perPage:
 *                 type: integer
 *                 description: Number of results per page.
 *                 example: 25
 *             required:
 *               - leadIds
 *               - type
 *     responses:
 *       200:
 *         description: Successfully retrieved enrichment data.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status:
 *                   type: string
 *                   example: "success"
 *                 success:
 *                   type: boolean
 *                   example: true
 *                 message:
 *                   type: string
 *                   example: "Enrichment data fetched successfully"
 *                 data:
 *                   type: array
 *                   description: Array of enriched contact records.
 *                   items:
 *                     type: object
 *                     properties:
 *                       first_name:
 *                         type: string
 *                         description: The first name of the person.
 *                         example: "Jane"
 *                       last_name:
 *                         type: string
 *                         description: The last name of the person.
 *                         example: "Anderson"
 *                       title:
 *                         type: string
 *                         description: The job title of the person.
 *                         example: "Marketing Director"
 *                       work_emails:
 *                         type: string
 *                         description: Work email address (may also be an array in some cases).
 *                         example: "jane.anderson@techcorp.com"
 *                       personal_emails:
 *                         type: array
 *                         description: List of personal email addresses.
 *                         items:
 *                           type: string
 *                           format: email
 *                         example: ["jane.a@gmail.com", "janderson@outlook.com"]
 *                       phone_numbers:
 *                         type: array
 *                         description: List of phone numbers.
 *                         items:
 *                           type: string
 *                         example: ["+1-555-123-4567"]
 *                       linkedin_url:
 *                         type: string
 *                         description: The LinkedIn profile URL of the person.
 *                         example: "linkedin.com/in/jane-anderson-987654"
 *                       company:
 *                         type: object
 *                         description: The company information associated with the person.
 *                         properties:
 *                           name:
 *                             type: string
 *                             description: The name of the company.
 *                             example: "TechCorp Solutions"
 *                           domain:
 *                             type: string
 *                             description: The primary domain of the company.
 *                             example: "techcorp.com"
 *       400:
 *         description: Bad Request - Invalid or empty leadIds array.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status:
 *                   type: string
 *                   example: "error"
 *                 success:
 *                   type: boolean
 *                   example: false
 *                 message:
 *                   type: string
 *                   example: "linkedinUrl must be a non-empty array"
 *       401:
 *         description: Unauthorized - Authentication failed
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status:
 *                   type: string
 *                   example: "error"
 *                 success:
 *                   type: boolean
 *                   example: false
 *                 message:
 *                   type: string
 *                   example: "ERR_AUTH_FAILED"
 *       404:
 *         description: Not Found - No enrichment data found for the provided identifiers.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status:
 *                   type: string
 *                   example: "error"
 *                 success:
 *                   type: boolean
 *                   example: false
 *                 message:
 *                   type: string
 *                   example: "Failed to retrieve people"
 *       500:
 *         description: Internal Server Error
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status:
 *                   type: string
 *                   example: "error"
 *                 success:
 *                   type: boolean
 *                   example: false
 *                 message:
 *                   type: string
 *                   example: "People cannot be shown"
 */

router.post('/by-details', [authenticateApiKey, validateEnrichment, perSecondLimiter], leadApiController.getEnrichment);

export default router;