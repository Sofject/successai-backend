import express from 'express';
const router = express.Router();


/**
 * @swagger
 * tags:
 *   - name: Data License
 *     description: Data License Overview
 * 
 * /v1/datalicense:
 *   get:
 *     tags:
 *       - Data License
 *     summary: Data License Overview
 *     description: |
 *       **Data License Overview**
 *       
 *       At **Success.ai**, we provide massive people and company datasets, as well as intent, job postings and IP web traffic de-anonymization data through **various licenses**. Whether you need our entire dataset or a custom subset, we can tailor a solution to meet your specific needs. To learn more, speak with one of our **Data Consultants**.
 *       
 *       **The Value of a Success.ai License**
 *       
 *       1. **On-Premise Data Access**: During the license period, you have the right to use the data on your premises in any way, as long as it complies with our **Terms and Conditions**.
 *       2. **Fastest Refresh Rate in the Industry**: We refresh our people and company data **continuously**, ensuring you always have the most up-to-date information. Updated files are delivered within a **maximum range of 4 to 8 weeks**, so your data stays current and actionable.
 *       3. **Unmatched Data Coverage**: Our dataset offers the largest **global coverage** with a focus on **accuracy, depth, and relevance**.
 *       4. **Dedicated Customer Success Team**: Our Data-feed and API customers receive dedicated support, including **Email support** on weekdays from **9:00 AM – 5:00 PM Eastern Time**, excluding holidays.
 *       5. **Unlimited Access at Scale**: Unlike search and matching APIs that become costly at scale, **Success.ai** provides **unlimited access** to high-quality data at a fraction of the price, making it ideal for **large-scale projects**.
 *       6. **Flexible Licensing Options**: We allow you to **customize the data** to ensure you only receive—and pay for—the profiles that matter most to your business.
 *       
 *       **Tailored Delivery Solutions**
 *       
 *       We offer a variety of delivery options to suit your needs, including **Cloud Platforms**: Deliveries via **S3, Snowflake**, flat files and more.
 *       
 *       **Why Choose Success.ai?**
 *       
 *       ✅ **Fastest Refresh Rate**: Stay ahead with data updated **continuously**.
 *       🌍 **Global Reach**: Access to **millions of verified profiles worldwide**.
 *       💰 **Cost-Effective**: Unlimited access at the market's most **competitive price**.
 *       🔍 **Tailored Solutions**: Custom datasets to fit your **unique requirements**.
 *       💡 **Exceptional Support**: Dedicated **customer success team** to ensure your success.
 *       
 *       **Overview**
 *       
 *       This documentation provides comprehensive information about Success.ai's B2B contact and company datasets available on data.success.ai as well as Snowflake Marketplace. It outlines our data sources, collection methodology, data processing techniques, quality assurance procedures, update frequency, and technical specifications to help users understand, evaluate, and effectively utilize our datasets.
 *     responses:
 *       200:
 *         description: Success - Data license information
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 message:
 *                   type: string
 *                   description: Status message
 *                   example: "Data license information retrieved successfully"
 *                 licenseInfo:
 *                   type: object
 *                   description: License information
 *       401:
 *         description: Unauthorized - Invalid API key
 *       429:
 *         description: Rate limit exceeded
 */

/**
 * @swagger
 * /v1/datasources:
 *   get:
 *     tags:
 *       - Data License
 *     summary: Data Sources
 *     description: |
 *       **Data Sources**
 *       
 *       **Primary Sources**
 *       
 *       Our dataset is compiled from multiple sources to ensure comprehensive coverage and accuracy:
 *       - Publicly Available Business Information
 *       - Professional networking platforms, like LinkedIn
 *       - Company websites and directories
 *       - Business social media profiles
 *       - Public business registries and databases
 *       
 *       **Web Data Collection**
 *       - Structured data from public web sources
 *       - Manifestly public data as defined under GDPR Article 9.2(e)
 *       
 *       **Third-Party Data Providers**
 *       - Partnerships with reputable data aggregators
 *       - Business information services
 *       
 *       **User-Contributed Data**
 *       - Opt-in business contact information
 *       - Professional information shared within our platform
 *     responses:
 *       200:
 *         description: Success - Data sources information
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 message:
 *                   type: string
 *                   description: Status message
 *                   example: "Data sources information retrieved successfully"
 *                 sourcesInfo:
 *                   type: object
 *                   description: Sources information
 *       401:
 *         description: Unauthorized - Invalid API key
 *       429:
 *         description: Rate limit exceeded
 */

/**
 * @swagger
 * /v1/dataprocessing:
 *   get:
 *     tags:
 *       - Data License
 *     summary: Data Processing Methodology
 *     description: |
 *       **Data Processing Methodology**
 *       
 *       **Data Extraction and Standardization**
 *       - Automated tools for public web data collection
 *       - API-based extraction from partner platforms
 *       - Bulk imports from data partnerships
 *       
 *       **Standardization Procedures**
 *       - Field normalization across sources
 *       - Country-specific formatting
 *       - Company/industry classification
 *       - Job title normalization and hierarchy mapping
 *       
 *       **Data Enrichment**
 *       - Entity resolution and matching
 *       - Cross-validation across sources
 *       - Probabilistic and deterministic matching
 *       
 *       **Data Augmentation**
 *       - Verification and enrichment algorithms
 *       - Company hierarchy mapping
 *       - Contact role and seniority classification
 *       - Tech stack enrichment
 *     responses:
 *       200:
 *         description: Success - Data processing methodology information
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 message:
 *                   type: string
 *                   description: Status message
 *                   example: "Data processing methodology information retrieved successfully"
 *                 processingInfo:
 *                   type: object
 *                   description: Processing methodology information
 *       401:
 *         description: Unauthorized - Invalid API key
 *       429:
 *         description: Rate limit exceeded
 */


/**
 * @swagger
 * /v1/dataupdates:
 *   get:
 *     tags:
 *       - Data License
 *     summary: Data Updates and Maintenance
 *     description: |
 *       **Data Updates and Maintenance**
 *       
 *       **Refresh Frequency**
 *       - Continuous, Daily refresh
 *       - Updates every 4-8 weeks
 *       
 *       **Update Methodology**
 *       - Continuous monitoring
 *       - Delta detection
 *       - Event-triggered updates
 *       
 *       **Historical Versioning**
 *       - Point-in-time recovery
 *       - Change history tracking
 *       - Audit trails
 *     responses:
 *       200:
 *         description: Success - Data updates and maintenance information
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 message:
 *                   type: string
 *                   description: Status message
 *                   example: "Data updates and maintenance information retrieved successfully"
 *                 updatesInfo:
 *                   type: object
 *                   description: Updates and maintenance information
 *       401:
 *         description: Unauthorized - Invalid API key
 *       429:
 *         description: Rate limit exceeded
 */

/**
 * @swagger
 * /v1/datalicense:
 *   get:
 *     tags:
 *       - Data License
 *     summary: Data License Overview
 *     description: |
 *       **Data License Overview**
 *       
 *       At **Success.ai**, we provide massive people and company datasets, as well as intent, job postings and IP web traffic de-anonymization data through **various licenses**. Whether you need our entire dataset or a custom subset, we can tailor a solution to meet your specific needs. To learn more, speak with one of our **Data Consultants**.
 *       
 *       **The Value of a Success.ai License**
 *       
 *       1. **On-Premise Data Access**: During the license period, you have the right to use the data on your premises in any way, as long as it complies with our **Terms and Conditions**.
 *       2. **Fastest Refresh Rate in the Industry**: We refresh our people and company data **continuously**, ensuring you always have the most up-to-date information. Updated files are delivered within a **maximum range of 4 to 8 weeks**, so your data stays current and actionable.
 *       3. **Unmatched Data Coverage**: Our dataset offers the largest **global coverage** with a focus on **accuracy, depth, and relevance**.
 *       4. **Dedicated Customer Success Team**: Our Data-feed and API customers receive dedicated support, including **Email support** on weekdays from **9:00 AM – 5:00 PM Eastern Time**, excluding holidays.
 *       5. **Unlimited Access at Scale**: Unlike search and matching APIs that become costly at scale, **Success.ai** provides **unlimited access** to high-quality data at a fraction of the price, making it ideal for **large-scale projects**.
 *       6. **Flexible Licensing Options**: We allow you to **customize the data** to ensure you only receive—and pay for—the profiles that matter most to your business.
 *       
 *       **Tailored Delivery Solutions**
 *       
 *       We offer a variety of delivery options to suit your needs, including **Cloud Platforms**: Deliveries via **S3, Snowflake**, flat files and more.
 *       
 *       **Why Choose Success.ai?**
 *       
 *       * ✅ **Fastest Refresh Rate**: Stay ahead with data updated **continuously**.
 *       * 🌍 **Global Reach**: Access to **millions of verified profiles worldwide**.
 *       * 💰 **Cost-Effective**: Unlimited access at the market's most **competitive price**.
 *       * 🔍 **Tailored Solutions**: Custom datasets to fit your **unique requirements**.
 *       * 💡 **Exceptional Support**: Dedicated **customer success team** to ensure your success.
 *       
 *       **Overview**
 *       
 *       This documentation provides comprehensive information about Success.ai's B2B contact and company datasets available on data.success.ai as well as Snowflake Marketplace. It outlines our data sources, collection methodology, data processing techniques, quality assurance procedures, update frequency, and technical specifications to help users understand, evaluate, and effectively utilize our datasets.
 *     responses:
 *       200:
 *         description: Success - Data license information
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 message:
 *                   type: string
 *                   description: Status message
 *                   example: "Data license information retrieved successfully"
 *                 licenseInfo:
 *                   type: object
 *                   description: License information
 *       401:
 *         description: Unauthorized - Invalid API key
 *       429:
 *         description: Rate limit exceeded
 */


// New route 1 - Data Sources
/**
 * @swagger
 * /v1/datasources:
 *   get:
 *     tags:
 *       - Data License
 *     summary: Data Sources
 *     description: |
 *       **Data Sources**
 *       
 *       **Primary Sources**
 *       - Publicly Available Business Information
 *       - Professional networking platforms (e.g., LinkedIn)
 *       - Company websites and directories
 *       - Business social media profiles
 *       - Public business registries and databases
 *       
 *       **Web Data Collection**
 *       - Structured data from public web sources
 *       - Manifestly public data under GDPR Article 9.2(e)
 *       
 *       **Third-Party Data Providers**
 *       - Partnerships with reputable data aggregators
 *       - Business information services
 *       
 *       **User-Contributed Data**
 *       - Opt-in business contact information
 *       - Professional information shared within our platform
 *     responses:
 *       200:
 *         description: Success - Data sources information
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 message:
 *                   type: string
 *                   example: "Data sources information retrieved successfully"
 *                 dataSources:
 *                   type: object
 *                   description: Data sources details
 *       401:
 *         description: Unauthorized - Invalid API key
 *       429:
 *         description: Rate limit exceeded
 */


/**
 * @swagger
 * /v1/dataprocessing:
 *   get:
 *     tags:
 *       - Data License
 *     summary: Data Processing Methodology
 *     description: |
 *       **Data Processing Methodology**
 *       
 *       **Data Extraction and Standardization**
 *       - Automated tools for public web data collection
 *       - API-based extraction from partner platforms
 *       - Bulk imports from data partnerships
 *       
 *       **Standardization Procedures**
 *       - Field normalization across sources
 *       - Country-specific formatting standardization
 *       - Company and industry classification mapping
 *       - Job title normalization and hierarchy classification
 *       
 *       **Data Enrichment**
 *       - Entity Resolution and Matching
 *         - Identify and merge duplicate records
 *         - Cross-validation across sources
 *         - Probabilistic and deterministic matching
 *       - Data Augmentation
 *         - Bespoke algorithms for enrichment
 *         - Company hierarchy mapping
 *         - Contact role and seniority classification
 *         - Technology stack enrichment
 *     responses:
 *       200:
 *         description: Success - Data processing methodology information
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 message:
 *                   type: string
 *                   example: "Data processing methodology information retrieved successfully"
 *                 dataProcessing:
 *                   type: object
 *                   description: Data processing methodology details
 *       401:
 *         description: Unauthorized - Invalid API key
 *       429:
 *         description: Rate limit exceeded
 */

/**
 * @swagger
 * /v1/datasecurity:
 *   get:
 *     tags:
 *       - Data License
 *     summary: Data Security and Compliance
 *     description: |
 *       **Data Security and Compliance**
 *       
 *       **Privacy Compliance**
 *       * **GDPR Compliance**
 *         * Processing based on legitimate interests (GDPR Article 6.1(f))
 *         * Processing of manifestly public data (GDPR Article 9.2(e))
 *         * Data subject rights honored (access, erasure, rectification, portability)
 *       * **CCPA Compliance**
 *         * Consumer rights honored
 *         * Disclosure of collection practices
 *         * Opt-out mechanisms
 *       
 *       **Data Security Measures**
 *       * **Storage Security**
 *         * Data encryption at rest and in transit
 *         * Secure cloud platforms (Azure)
 *         * Compliance with industry-leading security standards
 *       * **Access Controls**
 *         * IP restriction for server access
 *         * Web application firewalls
 *         * Secure authentication practices
 *       
 *       **Technical Specifications**
 *       
 *       **Data Schema**
 *       | **Field Category** | **Example Fields** | **Description** |
 *       |-------------------|-------------------|-----------------|
 *       | Identity | Full Name, Email, Phone | Contact identification information |
 *       | Professional | Job Title, Department, Seniority | Professional role information |
 *       | Company | Company Name, Industry, Size | Organizational details |
 *       | Location | Country, City, Region | Geographic information |
 *       | Social | LinkedIn URL, Twitter Handle | Professional social profiles |
 *       | Technology | Tech Stack, Tools Used | Technology usage information |
 *       | Custom | Custom Fields as Required | Customer-specific data points |
 *       
 *       **File Formats**
 *       * CSV
 *       * JSON
 *       * Parquet
 *       * Other formats available upon request
 *       
 *       **Delivery Methods**
 *       * Snowflake
 *       * Amazon S3
 *       * API Access
 *       * Other cloud platforms as needed
 *       
 *       **Data License Information**
 *       
 *       **License Terms**
 *       * **License Type**: Custom licenses; one-time purchase, monthly/quarterly/yearly subscription
 *       * **Usage Rights**: On-premise data usage subject to Terms and Conditions
 *       * **Customization**: Tailored subsets available based on customer requirements
 *       
 *       **Support and Services**
 *       * **Customer Support**: Email support available weekdays (9:00 AM – 5:00 PM Eastern Time)
 *       * **Dedicated Success Team**: For Data-feed and API customers
 *       * **Custom Delivery Options**: Available upon request
 *       
 *       **Contact Information**
 *       
 *       For questions about our dataset, methodology, or licensing:
 *       * **General Support**: support@success.ai
 *       * **General product demo**: [Book A Demo](https://calendly.com/viktor-success/dataset-data-needs-discussion-success-ai?month=2025-04)
 *       * **Enterprise datasets or high-limit API access**: [Schedule a free consultation](https://calendly.com/viktor-success/dataset-data-needs-discussion-success-ai?month=2025-04)
 *       * **Website**: www.success.ai
 *       
 *       **Additional Resources**
 *       * Success.ai [Privacy Policy](https://www.success.ai/privacy-policy)
 *       * Success.ai [Terms & Conditions](https://www.success.ai/terms-and-condition)
 *     responses:
 *       200:
 *         description: Success - Data security and compliance information
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 message:
 *                   type: string
 *                   example: "Data security and compliance information retrieved successfully"
 *                 dataSecurity:
 *                   type: object
 *                   description: Data security and compliance details
 *       401:
 *         description: Unauthorized - Invalid API key
 *       429:
 *         description: Rate limit exceeded
 */

export default router;