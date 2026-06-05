import { Configuration, OpenAIApi } from 'openai'
import { spam } from '../data/spam.js'
import * as utils from '../utils/utils.js'
import rollbar from '../utils/rollbar.js'
import { EmailStatusCategories } from './enum/email-status-categories.enum.js'
import EmailReplyParser from 'email-reply-parser'
import Variables from '../../campaigns/enum/campaign-variables.js'

const configuration = new Configuration({
  apiKey: process.env.OPENAI_API_KEY
})

const openai = new OpenAIApi(configuration)

function escapeRegExp(value = '') {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function normalizeTextForValidation(value = '') {
  return utils.stripHtmlTags(value || '')
    ?.replace(/\{\{[^}]+\}\}/g, ' ')
    ?.replace(/https?:\/\/\S+/gi, ' ')
    ?.replace(/\s+/g, ' ')
    ?.trim() || ''
}

function detectGibberishSegments(value = '') {
  const words = normalizeTextForValidation(value)
    .split(/\s+/)
    .map((word) => word.replace(/^[^a-z0-9]+|[^a-z0-9]+$/gi, ''))
    .filter(Boolean)

  const suspicious = new Set()

  for (const word of words) {
    const lower = word.toLowerCase()
    if (lower.length < 6) continue
    if (/([a-z])\1{4,}/i.test(lower)) {
      suspicious.add(word)
      continue
    }
    if (/[bcdfghjklmnpqrstvwxyz]{6,}/i.test(lower)) {
      suspicious.add(word)
      continue
    }

    const lettersOnly = lower.replace(/[^a-z]/g, '')
    if (lettersOnly.length < 6) continue
    const vowels = (lettersOnly.match(/[aeiou]/g) || []).length
    if (vowels === 0 || vowels / lettersOnly.length < 0.2) {
      suspicious.add(word)
    }
  }

  return Array.from(suspicious)
}

export function validateEmailContent(subject = '', body = '') {
  const validationText = `${normalizeTextForValidation(subject)} ${normalizeTextForValidation(body)}`.trim()
  const matchedSpamWords = Array.from(
    new Set(
      spam.filter((term) => new RegExp(`\\b${escapeRegExp(term)}\\b`, 'i').test(validationText))
    )
  )
  const gibberishMatches = detectGibberishSegments(validationText)

  return {
    spamCount: matchedSpamWords.length,
    matchedSpamWords,
    gibberishDetected: gibberishMatches.length > 0,
    gibberishMatches
  }
}

function removeResidualTermsFromHtml(content = '', terms = []) {
  if (!content || !terms?.length) return content

  let cleaned = content
  const sortedTerms = [...new Set(terms)]
    .filter(Boolean)
    .sort((a, b) => b.length - a.length)

  for (const term of sortedTerms) {
    const escaped = escapeRegExp(term)
    cleaned = cleaned
      .replace(new RegExp(`(^|[\\s>])${escaped}(?=[\\s<.,;:!?)]|$)`, 'gi'), '$1')
      .replace(new RegExp(`\\b${escaped}\\b`, 'gi'), '')
  }

  return cleaned
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\s+(<br\s*\/?>)/gi, '$1')
    .replace(/(<br\s*\/?>\s*){3,}/gi, '<br><br>')
    .replace(/>\s+</g, '><')
    .trim()
}

function cleanupOptimizedEmailContent(content = '') {
  let cleaned = content || ''

  for (let attempt = 0; attempt < 2; attempt++) {
    const validation = validateEmailContent('', cleaned)
    if (!validation.spamCount && !validation.gibberishDetected) {
      return {
        body: cleaned,
        validation
      }
    }

    cleaned = removeResidualTermsFromHtml(cleaned, [
      ...(validation.matchedSpamWords || []),
      ...(validation.gibberishMatches || [])
    ])
  }

  return {
    body: cleaned,
    validation: validateEmailContent('', cleaned)
  }
}

const format = (body) =>
  body
    .replaceAll(/\[.*?\]/g, '')
    .replaceAll('. ', '.\n\n')
    .replaceAll(/\n{1,}/g, '\n\n')

function extractEmailParagraphs(text = '') {
  const normalized = text
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()

  if (!normalized) return []

  const isGreetingLine = (line = '') =>
    /^(?:\{\{spin\|)?(?:dear|hi|hello|hey|greetings|bonjour|salut|bonsoir)\b/i.test(line)

  const isSignoffLine = (line = '') =>
    /^(?:\{\{spin\|)?(?:best regards|kind regards|warm regards|regards|sincerely|thank you|thanks|merci|cordialement|bien cordialement|meilleures salutations|bien a vous|bien à vous)\b/i.test(line)

  const isBulletLine = (line = '') => /^(?:[-*•]\s+|\d+[.)]\s+)/.test(line)
  const isBulletIntroLine = (line = '') => /:\s*$/.test(line)
  const isSignatureLine = (line = '') =>
    /^(?:\{\{senderName\}\}|\{\{signature\}\}|thanks,?|best regards,?|kind regards,?|warm regards,?|regards,?)$/i.test(line)

  const rawLines = normalized.split('\n')
  const lines = []

  for (let i = 0; i < rawLines.length; i++) {
    const trimmedLine = rawLines[i].trim()

    if (!trimmedLine) {
      const previousLine = lines.length ? lines[lines.length - 1] : ''
      let nextLine = ''

      for (let j = i + 1; j < rawLines.length; j++) {
        const candidate = rawLines[j].trim()
        if (candidate) {
          nextLine = candidate
          break
        }
      }

      if (
        (isBulletIntroLine(previousLine) && isBulletLine(nextLine)) ||
        (isBulletLine(previousLine) && isBulletLine(nextLine))
      ) {
        continue
      }

      lines.push('')
      continue
    }

    lines.push(trimmedLine)
  }

  const paragraphs = []
  let currentParagraph = []

  const flushParagraph = () => {
    if (!currentParagraph.length) return
    const paragraph = currentParagraph.join('\n').trim()
    if (paragraph) paragraphs.push(paragraph)
    currentParagraph = []
  }

  for (const line of lines) {
    if (!line) {
      flushParagraph()
      continue
    }

    if (!currentParagraph.length) {
      currentParagraph.push(line)
      continue
    }

    const previousLine = currentParagraph[currentParagraph.length - 1]
    const currentStartsWithSignoff = isSignoffLine(currentParagraph[0])
    const previousIsGreeting = isGreetingLine(previousLine)
    const previousIsBullet = isBulletLine(previousLine)
    const lineIsBullet = isBulletLine(line)
    const lineIsSignoff = isSignoffLine(line)
    const lineIsSignature = isSignatureLine(line)

    if (currentStartsWithSignoff && (lineIsSignature || isSignoffLine(line))) {
      currentParagraph.push(line)
      continue
    }

    if (lineIsBullet && isBulletIntroLine(previousLine)) {
      currentParagraph.push(line)
      continue
    }

    if (previousIsBullet && lineIsBullet) {
      currentParagraph.push(line)
      continue
    }

    if (previousIsGreeting) {
      flushParagraph()
    } else if (previousIsBullet && !lineIsBullet) {
      flushParagraph()
    } else if (!currentStartsWithSignoff && lineIsSignoff) {
      flushParagraph()
    } else if (currentStartsWithSignoff) {
      flushParagraph()
    } else if (!currentStartsWithSignoff && !previousIsBullet && lineIsBullet) {
      flushParagraph()
    } else {
      flushParagraph()
    }

    currentParagraph.push(line)
  }

  flushParagraph()
  return paragraphs
}

async function getTextResponse (prompt, model = process.env.OPENAI_CLASSIFICATION_MODEL || 'gpt-4o-mini') {
  const chatCompletion = await openai.createChatCompletion({
    model: model,
    messages: [{ role: 'user', content: prompt }]
  })
  return chatCompletion.data.choices[0].message.content
}

function validateAndNormalizeSpintax (content) {
  if (!content || typeof content !== 'string') return ''

  let cleaned = content
  const closingSpinRegex = /\{\{spin\|(?:best regards|kind regards|warm regards|regards|sincerely|thank you|thanks|merci|cordialement|bien cordialement|meilleures salutations|bien a vous|bien à vous)(?:\|[^{}]+)*\}\}/i

  // Step 1: Basic cleanup
  cleaned = cleaned
    .replace(/&nbsp;/gi, ' ')
    .replace(/\r\n/g, '\n')
    .replace(/^\s*>\s?/gm, '')

  // Step 2: Fix placeholder brackets - convert [Your Name], [YourName], etc. to {{senderName}}
  cleaned = cleaned.replace(/\[Your\s*Name\]/gi, '{{senderName}}')
  cleaned = cleaned.replace(/\[Name\]/gi, '{{senderName}}')
  cleaned = cleaned.replace(/\[Sender\s*Name\]/gi, '{{senderName}}')
  
  // Step 2.1: Replace {{yourName}} with {{senderName}} (legacy support)
  cleaned = cleaned.replace(/\{\{yourName\}\}/gi, '{{senderName}}')

  // Step 3: Fix SpinTax formatting issues - AGGRESSIVE cleaning
  // Process each {{spin|...}} block individually (supports nested variables like {{firstName}})
  cleaned = cleaned.replace(/\{\{spin\|((?:[^{}]|\{\{[^{}]*\}\})*)\}\}/gi, (match, options) => {
    // Split by | but preserve content inside nested {{...}} blocks
    const splitOptions = []
    let currentOption = ''
    let braceDepth = 0
    
    for (let i = 0; i < options.length; i++) {
      const char = options[i]
      const nextChar = options[i + 1]
      
      if (char === '{' && nextChar === '{') {
        braceDepth++
        currentOption += '{{'
        i++ // Skip next char
      } else if (char === '}' && nextChar === '}') {
        braceDepth--
        currentOption += '}}'
        i++ // Skip next char
      } else if (char === '|' && braceDepth === 0) {
        splitOptions.push(currentOption)
        currentOption = ''
      } else {
        currentOption += char
      }
    }
    if (currentOption) {
      splitOptions.push(currentOption)
    }
    
    // Clean each option
    const cleanedOptions = splitOptions
      .map(opt => {
        // Trim each option completely
        let cleanOpt = opt.trim()
        // Remove any trailing spaces before punctuation that might have been added
        cleanOpt = cleanOpt.replace(/\s+([,.;:!?])/g, '$1')
        return cleanOpt
      })
      .filter(opt => opt.length > 0) // Remove any empty options
      .join('|')
    return `{{spin|${cleanedOptions}}}`
  })

  // Step 4: Fix any remaining spacing issues in SpinTax
  // Remove any spaces before | 
  cleaned = cleaned.replace(/\s+\|/g, '|')
  // Remove any spaces after | (but preserve spaces that are part of the text)
  cleaned = cleaned.replace(/\|\s+/g, '|')
  // Remove trailing spaces before }}
  cleaned = cleaned.replace(/\s+\}\}/g, '}}')

  // Step 5: Fix malformed braces
  cleaned = cleaned.replace(/\{\s+\{/g, '{{')
  cleaned = cleaned.replace(/\}\s+\}/g, '}}')
  cleaned = cleaned.replace(/\{\s*\{\s*spin/g, '{{spin')

  // Step 6: Ensure no accidental spaces inside variable names
  cleaned = cleaned.replace(/\{\{\s+/g, '{{')
  cleaned = cleaned.replace(/\s+\}\}/g, '}}')

  // Step 7: Fix commas before variables that might conflict
  cleaned = cleaned.replace(/,\s+(\{\{(?!spin)[^}]+\}\})/g, ' $1')

  // Step 8: Clean up general spacing and punctuation
  cleaned = cleaned
    .replace(/\s+([,.;:!?])/g, '$1')
    .replace(/([.,!?])(?!\s|\n)/g, '$1 ')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n\s+/g, '\n')
    .replace(/\n{3,}/g, '\n\n')

  // Step 8.1: Force sign-off blocks onto their own closing lines so Quill
  // can mirror the original email's signature layout.
  cleaned = cleaned
    .replace(new RegExp(`(${closingSpinRegex.source})\\s*,?\\s*(\\{\\{senderName\\}\\})`, 'gi'), '$1\n$2')
    .replace(/(\{\{senderName\}\})\s*(\{\{signature\}\})/gi, '$1\n$2')
    .replace(new RegExp(`([^\\n])\\s+(${closingSpinRegex.source})`, 'gi'), '$1\n\n$2')

  // Step 9: Ensure clean spacing around SpinTax and variable blocks
  cleaned = cleaned.replace(/\}\}([a-zA-Z0-9])/g, '}} $1')
  cleaned = cleaned.replace(/([a-zA-Z0-9])\{\{/g, '$1 {{')

  // Step 10: Validate and remove invalid variables (only keep variables from the allowed list)
  const validVariables = Variables.map(v => v.toLowerCase())
  cleaned = cleaned.replace(/\{\{([^}]+)\}\}/g, (match, variableName) => {
    // Check if it's a spintax block
    if (variableName.trim().toLowerCase().startsWith('spin|')) {
      return match // Keep spintax blocks as is
    }
    // Check if it's a valid variable
    const varName = variableName.trim().toLowerCase()
    if (validVariables.includes(varName)) {
      return match // Keep valid variables
    }
    // Remove invalid variables (replace with empty string)
    return ''
  })

  return cleaned.trim()
}

export async function generateWarmupEmailTemplate (subject) {
  try {
    const emailBody = await getTextResponse(
      `Write a plagiarism-free professional email body without a subject, and no "dear," "hello," or "hi" is required in the body of the email. It should be not more than 50 words based on the ${subject} and conclude with "With thanks" or "Best regards." Ensure that the reply does not generate a greeting or any name or variables. And if any, don't add the word "undefined" in the body.`
    )

    if (typeof emailBody === 'string') {
      const count = await utils.countString(emailBody)

      if (count > 50) {
        return generateWarmupEmailTemplate(subject)
      }

      return {
        subject,
        body: emailBody
      }
    } else {
      throw new Error('Invalid email body response')
    }
  } catch (err) {
    // console.log('openApi Error', err);
    rollbar.error('openApi Error', err)
  }
}

export async function generateWarmupEmail (subject) {
  try {
    const emailBody = await getTextResponse(
      `Write a plagiarism-free professional email body without a subject, and no "dear," "hello," or "hi" is required in the body of the email. It should be not more than 50 words based on the ${subject} and conclude with "With thanks" or "Best regards." Ensure that the reply does not generate a greeting or any name or variables. And if any, don't add the word "undefined" in the body.`
    )

    if (typeof emailBody === 'string') {
      const count = await utils.countString(emailBody)
      if (count > 50) {
        return generateWarmupEmail(subject)
      }

      return {
        subject,
        body: format(emailBody)
      }
    } else {
      throw new Error('Invalid email body response')
    }
  } catch (err) {
    // console.log('openApi Error', err);
    rollbar.error('openApi Error', err)
  }
}

export async function generateWarmupEmailReply (emailBody) {
  const body = await getTextResponse(
    `Write a plagiarism-free professional email reply based on the body content of the email, ${emailBody} not more that 40 words. Conclude with "With thanks" or "Best regards." Ensure that the reply does not generate a greeting and any name or variables or certainly in email body`
  )

  const count = await utils.countString(body)
  if (count > 50) {
    await generateWarmupEmailReply(emailBody)
    return {
      body: format(body)
    }
  }

  return {
    body: format(body)
  }
}

function textToBrParagraphs (text) {
  return extractEmailParagraphs(text)
    .map(para => para.replace(/\n/g, '<br>'))
    .join('<br><br>')
}

function textToQuillHTML (text) {
  return extractEmailParagraphs(text)
    .map(para => `<p>${para.replace(/\n/g, '<br>')}</p>`)
    .join('<p><br></p>')
}

export async function generateEmail (prompt) {
  const email = await getTextResponse(
    `Give me subject and email of ${prompt} in 200 words and subject must be less than 4 words also please do not include I hope this email finds you well`
  )
  return textToBrParagraphs(email.replaceAll('I hope this email finds you well. ', ''))
}

export async function generateLabel (reply) {
  try {
    const label = await getTextResponse(`
    -- Prompt Objective --
    Translate the prospect's email response to English if it's in another language. Then, assign one of the following statuses based on their explanation:
    1. Interested: The person shows engagement by seeking more details, asking questions, or suggesting further discussion about a new business opportunity, counteroffer, or collaboration.
    2. Not interested: The response indicates no need for the product or service.
    3. Closed: The email clearly confirms the deal is done or moving forward commercially. Examples: payment done, contract signed, approved, onboarding confirmed, ready to proceed, or "it was nice doing business with you".
    4. Wrong person: The person is deceased, no longer employed, or not responsible for these inquiries.
    5. Meeting booked: The email includes plans for scheduling a future meeting or a scheduling tool link.
    6. Meeting completed: The email discusses a previously completed meeting or call.
    7. Out of office: The email is an automated response indicating unavailability due to vacation or holiday.
    8. Unsubscribed: The email requests to stop communication or expresses a strong desire to cease all messages.
    9. Other: For system-generated messages, delivery failures, vague acknowledgements, one-word replies, courtesy replies, or messages with no clear business intent. Examples: "ok", "okay", "noted", "received", "thanks", "sure", "fine".
    -- Prompt Output --
    Provide only the status corresponding to the prospect's email response.
    Email: ${reply}
  `)
    return label.replaceAll('Status: ', '')
  } catch {
    return 'Lead'
  }
}

export async function optimizeEmail (email) {
  const urlRegex = /<a\s+[^>]*href="([^"]+)"[^>]*>[^<]+<\/a>/g
  const links = []
  let match
  while ((match = urlRegex.exec(email)) !== null) {
    links.push(match[0])
  }

   const emailWithoutLinks = email.replace(urlRegex, '')
     
  const sanitizeHtml = (emailContent) => {
    return emailContent
      .replace(/>\s+</g, '><')
      .replace(/(<br\s*\/?>\s*){2,}/g, '\n')
  }

  const removeCodeBlock = (text) => {
    return text
      .replace(/^```html\s*/i, "")
      .replace(/^```/i, "")
      .replace(/```$/i, "")
      .trim();
  };

  const prompt = `
         This is my email:
          ${emailWithoutLinks}
           Please optimize it with the following rules:
           1. Keep it under 110 words.
           2. Reading time less than 0.8 minutes.
           3. Preserve HTML tags like <p> and <br>.
           4. Replace spam words like ${spam}.
           5. Return ONLY raw HTML.
           6. Do NOT wrap response in markdown or \`\`\`.
           7. Preserve existing variables like {{firstName}} exactly as they are.
           8. Do NOT add placeholders like [Your Name], [Your Position], or example emails.
           9. If a placeholder is necessary, use only {{variableName}} format and never square brackets [].
           10. End the email with a simple closing like "Best regards".
           `;

  const optimized = await getTextResponse(prompt);
  const cleanedResponse = removeCodeBlock(optimized);
  const cleanedOptimizedEmail = sanitizeHtml(cleanedResponse);

  const finalEmail = cleanedOptimizedEmail || emailWithoutLinks;

  const optimizedEmailWithLinks =
    links.length > 0
      ? `${finalEmail}\n\n${links.join('\n')}`
      : finalEmail;

  return cleanupOptimizedEmailContent(optimizedEmailWithLinks).body
}




export async function evaluateEmailReply (emailBody) {
  try {
    const parsedEmail = await parseEmailContent(emailBody)
    const prompt = generateMailStatusPrompt(parsedEmail)
    const statusResponseFromGpt = await getTextResponse(prompt)
    return getStatusFromGPTResponse(statusResponseFromGpt)
  } catch (error) {
    console.error('Error while evaluating email status..', error)
    return 'not_processed'
  }
}

export async function parseEmailContent (email) {
  const parsedEmail = new EmailReplyParser().read(email ?? '')
  return parsedEmail.getVisibleText()
}

const generateMailStatusPrompt = (email) => `
-- Prompt Objective --
Translate the prospect's email response to English if it's in another language. Then, assign one of the following statuses based on their explanation:
1. Interested: The person shows engagement by seeking more details, asking questions, or suggesting further discussion about a new business opportunity, counteroffer, or collaboration.
2. Not interested: The response indicates no need for the product or service.
3. Closed: The email clearly confirms the deal is done or moving forward commercially. Examples include "payment has been done", "contract signed", "we are moving forward", "please start onboarding", "we are on board", or "it was nice doing business with you".
4. Unsubscribed: The email requests to stop communication or expresses a strong desire to cease all messages.
5. Wrong person: The person is deceased, no longer employed, or not responsible for these inquiries.
6. Meeting booked: The email is about planning, proposing, confirming, or scheduling a future meeting, call, demo, or appointment.
7. Meeting completed: The email clearly says the meeting/call already happened or was completed. Examples include "the meeting went great", "great speaking today", "thanks for the call", "it was nice meeting you", or discussion after a completed meeting.
8. Out of office: The email is an automated response indicating unavailability due to vacation or holiday.
9. Other: Use for system-generated messages, delivery failures, vague acknowledgements, one-word replies, courtesy replies, or messages with no clear business intent. Examples include "ok", "okay", "noted", "received", "thanks", "sure", or similarly non-meaningful responses.
Priority rule:
- If the email clearly confirms payment, signed agreement, commercial approval, onboarding, or a completed sale, return "Closed".
- If the email mentions that a meeting or call already happened, return "Meeting completed" and not "Meeting booked".
- If the email is only about planning a future meeting, return "Meeting booked".
- If the email is short, vague, or only acknowledges receipt without clear intent, return "Other".
-- Prompt Output --
Provide only the status corresponding to the prospect's email response.
Email: ${email}
`

async function getStatusFromGPTResponse (gptStatus) {
  const normalizedStatus = gptStatus.trim()
  
  // Handle exact matches from the new prompt
  if (caseInsensitiveCompare(normalizedStatus, 'bounce')) {
    return EmailStatusCategories.BOUNCED
  } else if (caseInsensitiveCompare(normalizedStatus, 'auto-reply')) {
    return EmailStatusCategories.OTHER
  } else if (caseInsensitiveCompare(normalizedStatus, EmailStatusCategories.NOT_INTERESTED)) {
    return EmailStatusCategories.NOT_INTERESTED
  } else if (caseInsensitiveCompare(normalizedStatus, EmailStatusCategories.INTERESTED)) {
    return EmailStatusCategories.INTERESTED
  } else if (caseInsensitiveCompare(gptStatus, EmailStatusCategories.CLOSED)) {
    return EmailStatusCategories.CLOSED
  } else if (caseInsensitiveCompare(gptStatus, EmailStatusCategories.MEETING_BOOKED)) {
    return EmailStatusCategories.MEETING_BOOKED
  } else if (caseInsensitiveCompare(gptStatus, EmailStatusCategories.MEETING_COMPLETED)) {
    return EmailStatusCategories.MEETING_COMPLETED
  } else if (caseInsensitiveCompare(gptStatus, EmailStatusCategories.OUT_OF_OFFICE)) {
    return EmailStatusCategories.OUT_OF_OFFICE
  } else if (caseInsensitiveCompare(normalizedStatus, EmailStatusCategories.WRONG_PERSON)) {
    return EmailStatusCategories.WRONG_PERSON
  } else if (caseInsensitiveCompare(normalizedStatus, EmailStatusCategories.UNSUBSCRIBED)) {
    return EmailStatusCategories.UNSUBSCRIBED
  }
  return EmailStatusCategories.OTHER
}

const caseInsensitiveCompare = (value, comparedValue) =>
  value.toLowerCase().includes(comparedValue.toLowerCase())

export async function generateSpintaxEmail(prompt) {
  try {
    const spintaxPrompt = `
    Generate an email using spintax format where each variation is contained in {{spin|variation1|variation2|variation3}}. Convert the following content into spintax format with multiple variations:

    ${prompt}

    LANGUAGE PRESERVATION:
      - MUST preserve the EXACT language of the input email.
      - If input is in French, output MUST be in French.
      - If input is in Spanish, output MUST be in Spanish.
      - If input is in English, output MUST be in English.
      - DO NOT translate or change the language.
      - Create variations in the SAME language as the input.

    CRITICAL FORMATTING RULES:
      1. SpinTax format MUST be: {{spin|option1|option2|option3}}
      2. NO spaces before or after the "|" character.
      3. NO trailing spaces before "}}".
      4. Each option should be clean, trimmed text.
      5. Use {{senderName}} for signature – NEVER use placeholders like [Your Name], [Name], or {{yourName}}.
      6. Variables such as {{firstName}}, {{companyName}}, {{specificKeyIssue}}, {{senderName}}, etc. ARE ALLOWED inside {{spin}} blocks.
      7. DO NOT nest {{spin}} inside another {{spin}}.
      8. Do not include HTML tags or markup.
      9. Each {{spin}} block CAN contain text and variables.
      10. ONLY use variables from the allowed list.
      11. DO NOT create or use any variables that are NOT in the allowed list.
      12. AVOID DOUBLE PUNCTUATION: Do NOT end a spin option with a comma (or period) if the next character after the }} is already that same punctuation. For example, write {{spin|Quick question|Just wondering|Brief question}}, not {{spin|Quick question, |Just wondering, }} — the comma after the block is enough. Same for sign-offs: {{spin|Best regards|Kind regards}}, {{senderName}} not {{spin|Best regards,|Kind regards,}} {{senderName}}.

    ALLOWED VARIABLES:
      {{email}}, {{firstName}}, {{lastName}}, {{companyName}}, {{title}}, {{website}},
      {{location}}, {{signature}}, {{senderName}}, {{iceBreaker}}, {{phone}},
      {{dayOfWeek}}, {{date}}, {{specificKeyIssue}}

    CORRECT Examples (English):
      ✓ {{spin|Hi {{firstName}}|Hello {{firstName}}|Greetings {{firstName}}}},
      ✓ {{spin|Hi|Hello|Greetings}} {{firstName}},
      ✓ {{spin|I've noticed {{companyName}} is growing|It's clear {{companyName}} is expanding|I can see {{companyName}} is on a growth trajectory}}.
      ✓ {{spin|Best regards|Kind regards|Warm regards}}, {{senderName}}

    CORRECT Examples (French):
      ✓ {{spin|Bonjour {{firstName}}|Salut {{firstName}}|Bonsoir {{firstName}}}},
      ✓ {{spin|J'ai remarqué que {{companyName}} se développe|J'ai constaté que {{companyName}} est en croissance|J'ai observé que {{companyName}} est en pleine expansion}}.
      ✓ {{spin|Cordialement|Bien cordialement|Meilleures salutations}}, {{senderName}}

    INCORRECT Examples (DO NOT GENERATE):
      ✗ {{spin|Hello |Hi |Greetings }} — spaces before/after |
      ✗ {{spin|Hello| Hi| Greetings}} — invalid spacing
      ✗ {{spin|Hello|Hi|Greetings }} — trailing space before }}
      ✗ {{spin|I work with {{spin|many|several}} clients}} — nested spintax
      ✗ [Your Name] or {{yourName}}
      ✗ {{customVariable}} — not in allowed list

    STRUCTURE REQUIREMENTS:
      - Start with a greeting using {{spin}}, optionally containing {{firstName}}.
      - Body paragraphs should include multiple {{spin}} blocks with clean, valid options.
      - Variables CAN appear inside {{spin}} blocks for personalization.
      - End with {{spin}} closing and include {{senderName}} inside or after the closing spin block.
      - Each spintax option must be clean and trimmed.
      - ALL content MUST remain in the SAME language as the input.
      - ONLY use allowed variables.

    Example of PERFECT output format (English input):

    {{spin|Hi {{firstName}}|Hello {{firstName}}|Greetings {{firstName}}}},

    {{spin|I've noticed {{companyName}} is rapidly growing|It's clear {{companyName}} is expanding quickly|I can see {{companyName}} is on a strong growth trajectory}}.
    {{spin|I wanted to reach out|I'm reaching out|I am contacting you}} to explore if
    {{spin|we can assist|there's an opportunity for us to help|we could be of service}}.

    {{spin|Please let me know|Could we schedule a time|Would you be available}}
    to discuss this further? {{spin|I look forward to your reply|I await your response|Looking forward to hearing from you}}.

    {{spin|Best regards|Kind regards|Warm regards}}, {{senderName}}

    Example of PERFECT output format (French input):

    {{spin|Bonjour {{firstName}}|Salut {{firstName}}|Bonsoir {{firstName}}}},

    {{spin|En m'intéressant aux avocats|En recherchant des professionnels|En consultant des experts}}
    {{spin|je suis tombé sur|j'ai découvert|j'ai trouvé}} votre fiche Google.
    {{spin|J'ai découvert que {{companyName}} n'utilise pas|J'ai constaté que {{companyName}} n'utilise pas|J'ai remarqué que {{companyName}} n'utilise pas}}
    {{spin|l'IA pour générer des mandats|l'IA pour la génération de mandats|d'outil IA pour créer des mandats}}.

    {{spin|Nous déployons|On installe|Nous mettons en place}} pour des cabinets comme le vôtre
    {{spin|un mini-outil IA|une solution IA|un outil IA}}, générant 8–15 dossiers supplémentaires par trimestre.

    {{spin|Seriez-vous opposé à|Seriez-vous intéressé par|Accepteriez-vous de}} recevoir
    {{spin|le lien de l'article|plus d'informations|une démonstration}} ?
    {{spin|Si je me trompe, répondez STOP|Pas intéressé ? Dites STOP|Répondez STOP si besoin}}.

    {{spin|Merci|Cordialement|Bien à vous}}, {{senderName}}
`;


    const response = await getTextResponse(spintaxPrompt,'gpt-4-turbo');

    if (response) {
      const sanitised = response
        .replaceAll('I hope this email finds you well. ', '')
        .replaceAll('`', '')

      const polished = validateAndNormalizeSpintax(sanitised)
      return textToQuillHTML(polished)
    } else {
      throw new Error("Failed to generate spintax response");
    }
  } catch (error) {
    throw error;
  }
}
