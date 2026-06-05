import path from "path";
import fs from "fs";
import { htmlToText } from "html-to-text";
import moment from "moment";
import v8 from "v8";
import CampaignActivityType from "../../campaigns/enum/campaign-activity-type.enum.js";
import { SequencesType } from "../../campaigns/enum/campaign-sequences-type.enum.js";
import crypto from "crypto";
const wrapper = async () => {
    const cheerio = await import("cheerio");
    return cheerio;
};

export function searchFile(
  startPath,
  filter,
  depth,
  callback,
  folderDepth = 0
) {
  if (!fs.existsSync(startPath)) return;

  if (depth && !folderDepth) {
    folderDepth = 1;
  }

  var files = fs.readdirSync(startPath);
  for (var i = 0; i < files.length; i++) {
    var filename = path.join(startPath, files[i]);
    var stat = fs.lstatSync(filename);
    if (stat.isDirectory() && (!folderDepth || depth > folderDepth)) {
      folderDepth += 1;
      searchFile(filename, filter, depth, callback, folderDepth); //recurse
      folderDepth -= 1;
    } else if (filter.test(filename)) {
      callback(filename);
    }
  }
}

export function getDomainFromEmail(email) {
  const domain = email.split("@")[1];
  return domain;
}

export function maskEmail(email) {
  if (!email || !email.includes('@')) return 's*****@d****.com';
  const [local, domain] = email.split('@');
  const localFirstChar = local.charAt(0);
  const domainFirstChar = domain.charAt(0) || '';
  const domainLastPart = domain.split('.').pop() || '';
  return `${localFirstChar}****@${domainFirstChar}****.${domainLastPart}`;
}

export function maskPhoneNumber(phoneNumbers) {
  return phoneNumbers.map(phone => {
    const rawNumber = phone.raw_number?.replace(/\s/g, '');
    if (!rawNumber || rawNumber.length < 4) return { "sanitized_number": '+1****89' };
    const firstTwoDigits = rawNumber.slice(0, 2);
    const lastFourDigits = rawNumber.slice(-4);
    return { "sanitized_number": `${firstTwoDigits}****${lastFourDigits}` };
  });
}

export function flatObject(obj) {
  const result = {};
  const iterate = (obj, ck) => {
    Object.keys(obj).forEach((key) => {
      const rk = ck ? `${ck}.${key}` : key;

      if (typeof obj[key] !== "object" || Array.isArray(obj[key])) {
        result[rk] = obj[key];
      }

      if (
        typeof obj[key] === "object" &&
        !Array.isArray(obj[key]) &&
        obj[key] !== null
      ) {
        iterate(obj[key], rk);
      }
    });
  };
  iterate(obj);
  return result;
}

export function removeStringBetweenPlusAndAt(email) {
  const atIndex = email.indexOf("@");
  const plusIndex = email.indexOf("+");

  if (plusIndex !== -1 && atIndex !== -1) {
    const modifiedEmail =
      email.substring(0, plusIndex) + email.substring(atIndex);
    return modifiedEmail;
  } else {
    return email; // Return the original email if '+' or '@' are not found
  }
}

export function changeStringToUpperCaseAndBreak(string) {
  const words = string.split(/(?=[A-Z])/);
  const outputString = words
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
  return outputString;
}

// export function replaceVariables(template, data) {

//   const regex = /{{(.*?)}}/g;

//   const replacedString = template.replace(regex, (match, variable) => {

//     variable = variable.trim();
//     if (data[variable]) {
//       return data[variable];
//     } else {
//       return "";
//     }
//   });

//   return replacedString;
// }

export function replaceVariables(template, leadData, senderData) {
  const spinTaxvalues = replaceSpintax(template);
  const regex = /{{(.*?)}}/g;

  if (spinTaxvalues) {
    const replacedString = spinTaxvalues.replace(regex, (match, variable) => {
      variable = variable.trim();


      let fallback = '';
      const pipeIndex = variable.indexOf('|');
      if (pipeIndex !== -1) {
        const rawVarName = variable.substring(0, pipeIndex).trim();
        // first segment with spaces = spintax options, not a variable name
        if (/\s/.test(rawVarName)) {
          const options = variable.split('|').map(o => o.trim()).filter(Boolean);
          return options[Math.floor(Math.random() * options.length)] || '';
        }
        fallback = variable.substring(pipeIndex + 1).trim();
        variable = rawVarName;
      }

      if (variable === "signature") {
        const rawSignature = senderData?.signature || '';
        if (!rawSignature) return fallback || '';
        return rawSignature.replace(/{{\s*([^}]+?)\s*}}/g, (match, key) => {
          let sigFallback = '';
          let sigVarName = key.trim();
          const sigPipeIndex = sigVarName.indexOf('|');
          if (sigPipeIndex !== -1) {
            sigFallback = sigVarName.substring(sigPipeIndex + 1).trim();
            sigVarName = sigVarName.substring(0, sigPipeIndex).trim();
          }
          const sigVal = senderData[sigVarName];
          return (sigVal !== undefined && sigVal !== null && sigVal !== '')
            ? String(sigVal)
            : (sigFallback || '');
        });
      } if (variable === "senderName") {
        const senderVal = senderData[variable];
        return (senderVal !== undefined && senderVal !== null && senderVal !== '')
          ? String(senderVal)
          : (fallback || "");
      } else if (variable === "dayOfWeek") {
        return moment().format('dddd')
      } else if (variable === "date") {
        return moment().format("MMMM Do YYYY")
      } else if (
        leadData[variable] !== undefined &&
        leadData[variable] !== null
      ) {
        const val = leadData[variable];
        return (val !== '') ? String(val) : (fallback || "");
      } else if (
        variable in leadData &&
        typeof leadData[variable] !== "object"
      ) {
        const val = leadData[variable];
        return (val !== undefined && val !== null && val !== '') ? String(val) : (fallback || "");
      } else if (leadData.variables) {
        const leadVariable = leadData.variables.find(
          (v) => v.variableTitle === variable
        );
        if (leadVariable && leadVariable.type === "link") {
          return `<a href="${leadVariable.variableValue}">${leadVariable.textValue}</a>`;
        } else {
          return leadVariable
            ? leadVariable.variableValue !== null && leadVariable.variableValue !== ''
              ? leadVariable.variableValue
              : (fallback || "")
            : (fallback || "");
        }
      } else if (
        senderData[variable] !== undefined &&
        senderData[variable] !== null
      ) {
        const sVal = senderData[variable];
        return (sVal !== '') ? String(sVal) : (fallback || "");
      } else if (variable === "specificKeyIssue") {
        return fallback || "often a key priority";
      } else {
        return fallback || "";
      }
    });
    // Remove any remaining 'undefined' strings
    let cleanedString = replacedString.replace(/undefined/g, "");
    // Fix double punctuation (e.g. "Quick question,," or "Best regards..")
    cleanedString = cleanDoublePunctuation(cleanedString);
    return cleanedString;
  }
}


function cleanDoublePunctuation(text) {
  if (!text || typeof text !== 'string') return text;
  return text
    .replace(/,(\s*),/g, ',')   // comma (optional space) comma -> single comma
    .replace(/\.(\s*)\./g, '.') // period (optional space) period -> single period
    .replace(/;(\s*);/g, ';')   // semicolon duplicates
    .replace(/\?(\s*)\?/g, '?') // question mark duplicates
    .replace(/!(\s*)!/g, '!');  // exclamation mark duplicates
}

export function replaceSpintax(text) {
  if (!text || typeof text !== 'string') return text;

  // Normalize the text before processing to handle common issues
  let normalized = text
    // Replace HTML entities with regular spaces
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    // Normalize various types of whitespace to regular spaces (except newlines)
    .replace(/[\u00A0\u2000-\u200B\u202F\u205F\u3000]/g, ' ')
    // Remove carriage returns
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    // Clean up any malformed spacing around braces
    .replace(/\{\s+\{/g, '{{')
    .replace(/\}\s+\}/g, '}}');


  const regEx = /{{\s*spin\s*\|\s*((?:[^{}]|\{\{[^{}]*\}\})*)\s*}}/gi;

  let hasSpintax = true;
  let iterations = 0;
  const maxIterations = 50; // Prevent infinite loops
  
  while (hasSpintax && iterations < maxIterations) {
    iterations++;
    
    // Get all matches at once to avoid issues with text mutation during iteration
    let matches = normalized.match(regEx);

    if (matches === null) {
      hasSpintax = false;
    } else {
      matches.forEach((match) => {
        // Extract the spin content using the same regex
        const spinMatch = match.match(/{{\s*spin\s*\|\s*((?:[^{}]|\{\{[^{}]*\}\})*)\s*}}/i);
        if (!spinMatch || !spinMatch[1]) {
          return;
        }
        const spinContent = spinMatch[1];
        const options = [];
        let currentOption = '';
        let braceDepth = 0;
        
        for (let i = 0; i < spinContent.length; i++) {
          const char = spinContent[i];
          const nextChar = spinContent[i + 1];
          
          // Track when we enter/exit nested {{...}} blocks
          if (char === '{' && nextChar === '{') {
            braceDepth++;
            currentOption += '{{';
            i++; // Skip next char since we processed two chars
          } else if (char === '}' && nextChar === '}') {
            braceDepth--;
            currentOption += '}}';
            i++; // Skip next char since we processed two chars
          } else if (char === '|' && braceDepth === 0) {
            // Only split on | when we're not inside a nested {{...}} block
            options.push(currentOption.trim());
            currentOption = '';
          } else {
            currentOption += char;
          }
        }
        
        // Don't forget the last option
        if (currentOption) {
          options.push(currentOption.trim());
        }

        // Validate that we have options and select one randomly
        if (options.length > 0) {
          // Filter out any empty options
          const validOptions = options.filter(opt => opt.length > 0);
          
          if (validOptions.length > 0) {
            const random = Math.floor(Math.random() * validOptions.length);
            const selectedOption = validOptions[random];
            
            normalized = normalized.replace(match, selectedOption);
          }
        }
      });
    }
  }

  return normalized;
}

// export function stripHtmlTags(str) {
//   return str?.replace(/<[^>]*>?/gm, ' ').replace(/\s+/g, ' ').trim();
// }

export function stripHtmlTags(str) {
  return str
    ?.replace(/<\/?(b|i|u|p|div|span|br|strong|em|a|ul|ol|li|h[1-6])[^>]*>/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
export function ensureHttpsUrl(url) {
  if (!/^https:\/\//i.test(url)) {
    url = "https://" + url;
  }
  return url;
}

export function normalizeUrl(url) {
  if (!url || typeof url !== 'string') return url;
  
  try {
    // Decode URL if it's already encoded (handles double encoding)
    try {
      url = decodeURIComponent(url);
    } catch (e) {
      // If decoding fails, try single decode
      try {
        url = decodeURI(url);
      } catch (e2) {
        // If both fail, continue with original URL
      }
    }
    
    // Remove placeholder characters like […], ..., and ellipsis (U+2026)
    url = url.replace(/\[…\]/g, '');
    url = url.replace(/…/g, ''); // Horizontal ellipsis character
    url = url.replace(/\.\.\./g, '');
    url = url.replace(/\[\.\.\.\]/g, '');
    
    // Remove all spaces from the URL
    url = url.replace(/\s+/g, '');
    
    // Trim the URL
    url = url.trim();
    
    // If empty after normalization, return as is
    if (!url) return url;
    
    // Ensure it starts with http:// or https://
    if (!/^https?:\/\//i.test(url)) {
      url = `https://${url}`;
    }
    
    return url;
  } catch (error) {
    // If any error occurs, return the original URL
    return url;
  }
}

export function isGmailOrYahooEmail(email) {
  const gmailRegex = /@gmail\.com$/;
  const yahooRegex = /@yahoo\.com$/;

  return gmailRegex.test(email) || yahooRegex.test(email);
}

export function extractEmailsFromString(text) {
  const emailPattern = /[\w.-]+@[\w.-]+\.[A-Za-z]{2,}/g;
  const emails = text.match(emailPattern) || [];
  return emails;
}

export function countString(str) {
  const specialCharsRegex = /[!@#$%^&*()_+{}\[\]:;<>,.?~\\/-]/g;
  str = str.replace(specialCharsRegex, "").replace("  ", " ");
  const words = str.split(/\s+/); // Split the string by whitespace characters
  return words.length;
}

export function convertHtmlToText(html) {
  const result = htmlToText(html, {
    singleNewLineParagraphs: true,
    ignoreImage: true,
    formatters: {
      anchor: (el, walk, builder, opts) => {
        builder.openBlock();
        walk(el.children, builder);
        builder.closeBlock();
      },
    },
  });
  return result;
}

export function convertToTextAsHtml(html) {
  let textAsHtml = html
    .replace(/<div id="Zm-_Id_-Sgn"[\s\S]*?<\/div>/g, "")
    .replace(/<div id="Zm-_Id_-Sgn1"[\s\S]*?<\/br>/g, "")
    .replace(/<\/?div.*?>/g, "")
    .replace(/<br>/g, "<br/>")
    .replace(/<img(.*?)>/g, "")
    .replace(/----/g, "")
    .replace(/---/g, ":");
  return textAsHtml;
}

export function convertTimestampToTimezone(timestamp, timezone) {
  // Create a Moment.js object from the timestamp
  const numberTime = Number(timestamp);
  const momentDate = moment(numberTime);

  // Set the timezone
  const time = momentDate.tz(timezone);
  return time;
  // Return the timestamp in milliseconds in the specified timezone
  // const date = momentDate.valueOf();
  // return date;
}

export function normalizeTimezone(timezone) {
  if (!timezone || typeof timezone !== 'string') {
    return timezone;
  }

  const deprecatedTimezoneMap = {
    'Asia/Calcutta': 'Asia/Kolkata',
    'Europe/Kiev': 'Europe/Kyiv',
    'Asia/Katmandu': 'Asia/Kathmandu',
    'Asia/Rangoon': 'Asia/Yangon',
    'America/Argentina/ComodRivadavia': 'America/Argentina/Catamarca',
    'America/Atka': 'America/Adak',
    'America/Buenos_Aires': 'America/Argentina/Buenos_Aires',
    'America/Catamarca': 'America/Argentina/Catamarca',
    'America/Cordoba': 'America/Argentina/Cordoba',
    'America/Ensenada': 'America/Tijuana',
    'America/Fort_Wayne': 'America/Indiana/Indianapolis',
    'America/Indianapolis': 'America/Indiana/Indianapolis',
    'America/Jujuy': 'America/Argentina/Jujuy',
    'America/Knox_IN': 'America/Indiana/Knox',
    'America/Louisville': 'America/Kentucky/Louisville',
    'America/Mendoza': 'America/Argentina/Mendoza',
    'America/Montreal': 'America/Toronto',
    'America/Porto_Acre': 'America/Rio_Branco',
    'America/Rosario': 'America/Argentina/Cordoba',
    'America/Santa_Isabel': 'America/Tijuana',
    'America/Shiprock': 'America/Denver',
    'America/Virgin': 'America/Port_of_Spain',
    'Antarctica/South_Pole': 'Pacific/Auckland',
    'Asia/Ashkhabad': 'Asia/Ashgabat',
    'Asia/Chongqing': 'Asia/Shanghai',
    'Asia/Chungking': 'Asia/Shanghai',
    'Asia/Dacca': 'Asia/Dhaka',
    'Asia/Harbin': 'Asia/Shanghai',
    'Asia/Kashgar': 'Asia/Urumqi',
    'Asia/Macao': 'Asia/Macau',
    'Asia/Saigon': 'Asia/Ho_Chi_Minh',
    'Asia/Tel_Aviv': 'Asia/Jerusalem',
    'Asia/Thimbu': 'Asia/Thimphu',
    'Asia/Ujung_Pandang': 'Asia/Makassar',
    'Asia/Ulan_Bator': 'Asia/Ulaanbaatar',
    'Atlantic/Faeroe': 'Atlantic/Faroe',
    'Atlantic/Jan_Mayen': 'Europe/Oslo',
    'Australia/ACT': 'Australia/Sydney',
    'Australia/Canberra': 'Australia/Sydney',
    'Australia/Currie': 'Australia/Hobart',
    'Australia/LHI': 'Australia/Lord_Howe',
    'Australia/NSW': 'Australia/Sydney',
    'Australia/North': 'Australia/Darwin',
    'Australia/Queensland': 'Australia/Brisbane',
    'Australia/South': 'Australia/Adelaide',
    'Australia/Tasmania': 'Australia/Hobart',
    'Australia/Victoria': 'Australia/Melbourne',
    'Australia/West': 'Australia/Perth',
    'Australia/Yancowinna': 'Australia/Broken_Hill',
    'Europe/Belfast': 'Europe/London',
    'Europe/Tiraspol': 'Europe/Chisinau',
    'Pacific/Johnston': 'Pacific/Honolulu',
    'Pacific/Midway': 'Pacific/Pago_Pago',
    'Pacific/Ponape': 'Pacific/Pohnpei',
    'Pacific/Samoa': 'Pacific/Pago_Pago',
    'Pacific/Truk': 'Pacific/Chuuk',
    'Pacific/Yap': 'Pacific/Chuuk',
    'Chile/EasterIsland': 'Pacific/Easter'
  };

  const timezoneMatch = timezone.match(/^([^\s(]+)(\s*\([^)]+\))?$/);
  if (!timezoneMatch) {
    return timezone;
  }

  const timezoneName = timezoneMatch[1];
  const gmtOffset = timezoneMatch[2] || '';

  const normalizedName = deprecatedTimezoneMap[timezoneName] || timezoneName;

  if (normalizedName !== timezoneName) {
    return normalizedName + gmtOffset;
  }

  return timezone;
}

export function getTotalHeapSizeInGB() {
  const totalHeapSize = v8.getHeapStatistics().total_available_size;
  const totalHeapSizeInGB = (totalHeapSize / 1024 / 1024 / 1024).toFixed(2);
  // console.log(`Total heap size: ${totalHeapSizeInGB} GB`);
}

export function processSkills(skills) {
  const availableValues = [
    'departments',
    'education campus',
    'education major',
    'education specialization',
    'employment history description',
    'employement history start date',
    'employment history title',
    'languages',
    'title'
  ];

  const skillMapping = {
    'education campus': 'education.campus',
    'education major': 'education.major',
    'education specialization': 'education.specialization',
    'employment history description': 'employment_history.description',
    'employement history start date': 'employment_history.start_date',
    'employment history title': 'employment_history.title',
    'languages': 'languages',
    'title': 'title',
    'departments': 'departments'
  };

  const matchedSkills = [];
  const unmatchedSkills = [];

  skills.forEach(skill => {
    if (availableValues.includes(skill)) {
      matchedSkills.push(skillMapping[skill] || skill);
    } else {
      unmatchedSkills.push(skill);
    }
  });

  return { matchedSkills, unmatchedSkills };
}


export const getActivityByType = (sequenceType) => {
  switch (sequenceType) {
    case SequencesType.LINKEDIN_CONNECT:
      return "Linkedin Invite Sent";
    case SequencesType.LINKEDIN_MESSAGE:
      return "Linkedin Message Sent";
    case SequencesType.LINKEDIN_INMAIL:
      return "Linkedin InMail Sent";
    case SequencesType.EMAIL:
      return "Email Sent";
  }
  }


export  const getActivityBySubject = (subject) => {
  switch (subject) {
    case "LINKEDIN INVITE":
      return CampaignActivityType?.linkedinInviteSent;
    case "LINKEDIN MESSAGE":
      return CampaignActivityType?.linkedinMessageSent;
    case "LINKEDIN INMAIL":
      return CampaignActivityType?.linkedinInMailSent;
    case "EMAIL":
      return CampaignActivityType?.Sent;
    default:
      return CampaignActivityType?.Sent;
  }
};

export const htmlToFormattedText = async (html) => {
 try {
    const $ = await wrapper().then(cheerio => cheerio.load(html));

    // Remove tracking images (1x1)
    $('img').each((_, img) => {
      if ($(img).attr('width') === '1' && $(img).attr('height') === '1') {
        $(img).remove();
      }
    });

    // Replace <br> with newlines
    $('br').replaceWith('\n');

    // Add newlines after <p> for paragraph separation
    $('p').each((_, p) => {
      $(p).after('\n');
    });

    // Get full body text
    let text = $.text();

    // Normalize spacing
    return text.replace(/\n{2,}/g, '\n\n').trim();
  } catch (error) {
    console.error('Error parsing HTML to text:', error);
    return '';
  }
}

export const isMessageStep = (data) => {
  return data.sequence_type ?  data.sequence_type === SequencesType.LINKEDIN_MESSAGE  : data.subject === "LINKEDIN MESSAGE";
};

export const isInMailStep = (data) => {
  return data.sequence_type ? data.sequence_type === SequencesType.LINKEDIN_INMAIL : data.subject === "LINKEDIN INMAIL";
};

export const isInvitationStep = (data) => {
  return data.sequence_type ? data.sequence_type === SequencesType.LINKEDIN_CONNECT : data.subject === "LINKEDIN INVITATION";
};

export function generateApiKeyWithHash(apiKey = null) {
  const key = apiKey ? apiKey : crypto.randomBytes(32).toString("hex");
  const hashedApiKey = crypto.createHash("sha256").update(key).digest("hex");

  return { apiKey: key, hashedApiKey };
}