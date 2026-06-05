export const COUNTRY_SYNONYMS = [
  {
    key: "United States",
    synonyms: [
      "US",
      "USA",
      "United States",
      "United States of America",
      "America",
    ],
  },
  {
    key: "United Kingdom",
    synonyms: ["UK", "United Kingdom"],
  },
  {
    key: "United Arab Emirates",
    synonyms: ["UAE", "United Arab Emirates"],
  },
];

export const matchAgainstMap = {
  locations: ["city", "state", "country"],
  titles: ["title"],
  departments: ["departments", "subdepartments"],
  industries: ["industry"],
  technologies: [
    "technology_names",
    "current_technologies.name",
  ],
  company_domains: ["primary_domain"],
  employee_count: ["estimated_num_employees"],
  annual_revenue: ["annual_revenue"],
  total_funding: ["total_funding"],
  keywords: ["name", "functions", "education", "employment_history", "headline"],
};

export const REGION_TO_COUNTRIES = {
  Europe: [
    "Albania","Andorra","Armenia","Austria","Azerbaijan","Belarus","Belgium","Bosnia and Herzegovina","Bulgaria","Croatia","Cyprus","Czechia","Czech Republic","Denmark","Estonia","Finland","France","Georgia","Germany","Greece","Hungary","Iceland","Ireland","Italy","Kazakhstan","Kosovo","Latvia","Liechtenstein","Lithuania","Luxembourg","Malta","Moldova","Monaco","Montenegro","Netherlands","North Macedonia","Norway","Poland","Portugal","Romania","Russia","Russian Federation","San Marino","Serbia","Slovakia","Slovenia","Spain","Sweden","Switzerland","Türkiye","Turkey","Ukraine","United Kingdom","UK","Vatican City"
  ],
  "North America": [
    "United States","USA","US","Canada","Mexico"
  ],
  "South America": [
    "Argentina","Bolivia","Brazil","Chile","Colombia","Ecuador","Guyana","Paraguay","Peru","Suriname","Uruguay","Venezuela"
  ],
  Asia: [
    "Afghanistan","Bahrain","Bangladesh","Bhutan","Brunei","Cambodia","China","Hong Kong","India","Indonesia","Iran","Iraq","Israel","Japan","Jordan","Kuwait","Kyrgyzstan","Laos","Lebanon","Malaysia","Maldives","Mongolia","Myanmar","Nepal","North Korea","Oman","Pakistan","Philippines","Qatar","Saudi Arabia","Singapore","South Korea","Sri Lanka","Syria","Taiwan","Tajikistan","Thailand","Timor-Leste","Turkmenistan","United Arab Emirates","UAE","Uzbekistan","Vietnam","Yemen"
  ],
  Africa: [
    "Algeria","Angola","Benin","Botswana","Burkina Faso","Burundi","Cabo Verde","Cameroon","Central African Republic","Chad","Comoros","Congo","Democratic Republic of the Congo","Djibouti","Egypt","Equatorial Guinea","Eritrea","Eswatini","Ethiopia","Gabon","Gambia","Ghana","Guinea","Guinea-Bissau","Ivory Coast","Côte d'Ivoire","Kenya","Lesotho","Liberia","Libya","Madagascar","Malawi","Mali","Mauritania","Mauritius","Morocco","Mozambique","Namibia","Niger","Nigeria","Rwanda","Sao Tome and Principe","Senegal","Seychelles","Sierra Leone","Somalia","South Africa","South Sudan","Sudan","Tanzania","Togo","Tunisia","Uganda","Zambia","Zimbabwe"
  ],
  Oceania: [
    "Australia","New Zealand","Fiji","Papua New Guinea","Samoa","Solomon Islands","Tonga","Vanuatu","Micronesia","Kiribati","Palau","Tuvalu","Nauru","Marshall Islands"
  ],
  "Middle East": [
    "United Arab Emirates","UAE","Saudi Arabia","Qatar","Kuwait","Bahrain","Oman","Yemen","Jordan","Lebanon","Israel","Iraq","Iran"
  ]
};

export const matchAgainst = ["city", "state", "country"];
export const titles = ["title"];
export const departments = ["departments", "subdepartments"];
export const employee_count = ["estimated_num_employees"];
export const annual_revenue = ["annual_revenue"];
export const total_funding = ["total_funding"];