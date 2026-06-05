import swaggerJsdoc from 'swagger-jsdoc';

const options = {
  definition: {
    openapi: '3.0.0',
    info: {
      title: 'Success.ai',
      version: '1.0.0',
    },
  },
  apis: [
    'src/restApis/Intorduction/testApi.routes.js',
    'src/restApis/Intorduction/rateLimit.routes.js',
    'src/restApis/campaignsApis/campaignApi.routes.js',
    'src/restApis/accountsApis/accountApi.routes.js',
    'src/restApis/analyticsApis/analyticsApi.routes.js',
    'src/restApis/leadsApi/leadsApi.routes.js',
    'src/restApis/leadApi/leadApi.routes.js',
    'src/restApis/whitelabel/whitelabel.routes.js',
    'src/restApis/dataLicenseApis/dataLicense.routes.js',
    'src/restApis/listsApis/listApi.routes.js',
  ]
};

const openApiSpecification = swaggerJsdoc(options);

export default openApiSpecification;
