export function getFieldMappingLeads(type = "People") {
  if (type === "Companies") {
    return {
      name: "data.name",
      domain: "data.domain",
      website: "data.website",
      linkedin_url: "data.linkedin_url",
      industry: "data.industry",
      city: "data.city",
      state: "data.state",
      country: "data.country",
      employee_count: "data.employee_count",
      annual_revenue: "data.annual_revenue",
      founded_year: "data.founded_year",
      phone_numbers: "data.phone_numbers",
    };
  }
  return {
      name: "data.name",
      firstName: "data.first_name",
      lastName: "data.last_name",
      email: "data.email",
      title: "data.title",
      phoneNumbers: "data.phone_numbers",
      linkedInUrl: "data.linkedin_url",
      company: "data.company",
      companyDomain: "data.company_domain",
      industry: "data.industry",
      companyLocation: "data.company_location",
      city: "data.city",
      state: "data.state",
      country: "data.country",
      validationStatus: "data.validation_status",
      source: "source",
    };
}
