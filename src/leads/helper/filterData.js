export const filterLeadData = (lead) => {
  return {
    id: lead?.id ? lead?.id : "",
    name: lead?.name ? lead?.name : "",
    first_name: lead?.first_name ? lead?.first_name : "",
    last_name: lead?.last_name ? lead?.last_name : "",
    email: lead?.email ? lead.email : (lead?.personal_emails?.[0] || ""),
    email_status: lead?.email_status ? lead?.email_status : "",
    phone_numbers: lead?.phone_numbers?.[0]?.raw_number
      ? lead?.phone_numbers?.[0]?.raw_number
      : lead?.phone_numbers?.[0]?.sanitized_number || "",
    title: lead?.title ? lead?.title : "",
    location: `${lead?.city || ""}${lead?.city && lead?.state ? ", " : ""}${lead?.state || ""}`,
    country: lead?.country || lead?.country || "",
    company: lead?.organization?.name ? lead?.organization?.name : "",
    company_domain: lead?.organization?.primary_domain ? lead?.organization?.primary_domain : "",
    industry: lead?.organization?.industry ? lead?.organization?.industry : "",
    website: lead?.organization?.website_url ? lead?.organization?.website_url : "",
    state: lead?.state || "",
    city: lead?.city || "",
    company_location: [
      lead?.organization?.city,
      lead?.organization?.state,
      lead?.organization?.country
    ].filter(Boolean).join(", ") || "",
    profile_pic: lead?.photo_url ? lead?.photo_url : "",
    linkedin_url: lead?.linkedin_url ? lead?.linkedin_url : "",
    
  };
};
export const filterLeadDataPhone = (lead) => {
  return {
    id: lead?.id ? lead?.id : "",
    name: lead?.name ? lead?.name : "",
    first_name: lead?.first_name ? lead?.first_name : "",
    last_name: lead?.last_name ? lead?.last_name : "",
    email: lead?.email ? lead.email : (lead?.personal_emails?.[0] || ""),
    email_status: lead?.email_status ? lead?.email_status : "",
    phone_numbers: lead?.phone_numbers?.[0]?.raw_number
      ? lead?.phone_numbers?.[0]?.raw_number
      : lead?.phone_numbers?.[0]?.sanitized_number || "",
    title: lead?.title ? lead?.title : "",
    location: `${lead?.city || ""}${lead?.city && lead?.state ? ", " : ""}${lead?.state || ""}`,
    country: lead?.country || lead?.country || "",
    state: lead?.state || "",
    city: lead?.city || "",
    company: lead?.organization?.name ? lead?.organization?.name : "",
    company_domain: lead?.organization?.primary_domain ? lead?.organization?.primary_domain : "",
    industry: lead?.organization?.industry ? lead?.organization?.industry : "",
    website: lead?.organization?.website_url ? lead?.organization?.website_url : "",
    // phones: lead?.phone ? lead?.phone : "",
    company_location: [
      lead?.organization?.city,
      lead?.organization?.state,
      lead?.organization?.country
    ].filter(Boolean).join(", ") || "",
    profile_pic: lead?.photo_url ? lead?.photo_url : "",
    linkedin_url: lead?.linkedin_url ? lead?.linkedin_url : "",
  };
};
export const filterLeadDataCampaign = (lead) => {
  return {
    name: lead?.name ? lead?.name : "",
    firstName: lead?.first_name ? lead?.first_name : "",
    lastName: lead?.last_name ? lead?.last_name : "",
    email: lead?.email ? lead.email : (lead?.personal_emails?.[0] || ""),
    email_status: lead?.email_status ? lead?.email_status : "",
    title: lead?.title ? lead?.title : "",
    location: `${lead?.city || ""}${lead?.city && lead?.state ? ", " : ""}${lead?.state || ""}`,
    country: lead?.country || lead?.country || "",
    website: lead?.organization?.website_url ? lead?.organization?.website_url : "",
    city: lead?.city || lead?.city || "",
    state: lead?.state || lead?.state || "",
    companyName: lead?.organization?.name ? lead?.organization?.name : "",
    industry: lead?.organization?.industry ? lead?.organization?.industry : "",
    company_location: [
      lead?.organization?.city,
      lead?.organization?.state,
      lead?.organization?.country
    ].filter(Boolean).join(", ") || "",
    profile_pic: lead?.photo_url ? lead?.photo_url : "",
    linkedInUrl: lead?.linkedin_url ? lead?.linkedin_url : "",
  };
};

export const filterLeadDataCampaignPhone = (lead = {}) => {
  return {
    name: lead?.name || "",
    firstName: lead?.first_name || lead?.firstName || "",
    lastName: lead?.last_name || lead?.lastName || "",
    email: lead?.email || lead?.personal_emails?.[0] || "",
    email_status: lead?.email_status || "",
    title: lead?.title || "",
    location: `${lead?.city || ""}${lead?.city && lead?.state ? ", " : ""}${lead?.state || ""}`,
    country: lead?.country || "",
    companyName: lead?.organization?.name || lead?.companyName || "",
    industry: lead?.organization?.industry || lead?.industry || "",
    website: lead?.organization?.website_url || lead?.website || "",
    city: lead?.city || "",
    state: lead?.state || "",
     company_location:
      lead?.company_location ||
      [
        lead?.organization?.city,
        lead?.organization?.state,
        lead?.organization?.country
      ]
        .filter(Boolean)
        .join(", ") ||
      "",
    profile_pic: lead?.photo_url || "",
    linkedInUrl: lead?.linkedin_url || lead?.linkedInUrl || "",
    phone:
      lead?.phone_numbers?.[0]?.raw_number ||
      lead?.phone_numbers?.[0]?.sanitized_number ||
      "",
  };
};


export async function fetchLeadData(leadData) {
  const data = {
    leadId: leadData.id,
    firstName: leadData.first_name,
    lastName: leadData.last_name,
    email: leadData.email,
    linkedInUrl: leadData.linkedin_url,
    location: leadData?.country,
    companyName: leadData?.organization?.name,
    title: leadData?.title,
    country: leadData?.country || leadData?.country || "",
    website: leadData?.organization?.website_url ? leadData?.organization?.website_url : "",
    city: leadData?.city || leadData?.city || "",
    state: leadData?.state || leadData?.state || "",
    industry: leadData?.organization?.industry ? leadData?.organization?.industry : "",
    // phone: leadData?.phone_numbers?.[0]?.raw_number
    //   ? leadData?.phone_numbers?.[0]?.raw_number
    //   : leadData?.phone_numbers?.[0]?.sanitized_number || "",
  };

  return data;
}

export async function fetchLeadDataPhone(leadData) {
  const data = {
    leadId: leadData.id,
    firstName: leadData.first_name,
    lastName: leadData.last_name,
    email: leadData.email,
    linkedInUrl: leadData.linkedin_url,
    location: leadData?.country,
    companyName: leadData?.organization?.name,
    title: leadData?.title,
    website: leadData?.organization?.website_url ? leadData?.organization?.website_url : "",
    country: leadData?.country || leadData?.country || "",
    industry: leadData?.organization?.industry ? leadData?.organization?.industry : "",
    city: leadData?.city || leadData?.city || "",
    state: leadData?.state || leadData?.state || "",
    phone: leadData?.phone_numbers?.[0]?.raw_number
      ? leadData?.phone_numbers?.[0]?.raw_number
      : leadData?.phone_numbers?.[0]?.sanitized_number || "",
  };

  return data;
}

export function createLinkedInVariants(url){
  if (!url) return [];

  // normalize
  let normalized = url.replace(/^https?:\/\/(www\.)?/, '');
  normalized = normalized.replace(/\/$/, '');

  return [
    normalized,
    `https://${normalized}`,
    `https://www.${normalized}`,
    `http://${normalized}`,
    `http://www.${normalized}`,
    `${normalized}/`,
    `https://${normalized}/`,
    `https://www.${normalized}/`,
  ];
};
