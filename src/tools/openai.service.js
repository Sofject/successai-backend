import { Configuration, OpenAIApi } from 'openai';

const configuration = new Configuration({
  apiKey: process.env.OPENAI_API_KEY,
});

const openai = new OpenAIApi(configuration);

async function getTextResponse(prompt, model = process.env.OPENAI_CLASSIFICATION_MODEL || 'gpt-4o-mini') {
  const chatCompletion = await openai.createChatCompletion({
    model: model,
    messages: [{ role: 'user', content: prompt }],
  });
  return chatCompletion.data.choices[0].message.content;
}

export async function generateEmail(prompt) {
    const rawdata = `Give me email in this given details recipient = ${prompt.recipient}, sender = ${prompt.sender}, subject = ${prompt.subjectLine} tone = ${prompt.tone}, purpose = ${prompt.purpose} in 200 words also please do not include I hope this email finds you well`;
    const email = await getTextResponse(rawdata);
    return email;
}

export async function generateSubjectLine(prompt) {
    const rawdata = `Give me 5 to 6 subjectLine in this given details companyName = ${prompt.companyName}, emailAbout = ${prompt.emailAbout}, emailTone = ${prompt.emailTone} please do not include I hope this finds you well onece again give me only subject lines not full email`;
    const subject = await getTextResponse(rawdata);
    return subject;
}

export async function analyzeSubjectLine(prompt) {
    const rawdata = `Give me 5 to 6 subjectLine to improve these ginven subject Line = ${prompt.subjectName} please do not include I hope this finds you well onece again give me only subject lines not full email`;
    const subject = await getTextResponse(rawdata);
    return subject;
}

export async function grammerChecker(prompt) {
    const rawdata = `Please check the following text for grammar mistakes = ${prompt} In this prompt if does not have any mistack then return with this only : No Grametical Mistake Found`;
    const subject = await getTextResponse(rawdata);
    return subject;
}