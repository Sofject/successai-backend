export const labelPrompt = `
  Your role is to evaluate the provided email response by the prospect and provide the ouput
  *only* as "Status" mentioned.
  Direct Interested or Not interested:
  If the response requests more information, asks questions related to your offer, or suggests
  further dialogue about the proposal, output "Interested".
  If the response explicitly declines the offer or asks to cease communication, output "Not
  interested".
  If the response clearly indicates it was intended for another recipient, output "Wrong
  person".
  Bug
  Counteroffer or Mutual Opportunity:
  If the response proposes a business opportunity, a counteroffer, or suggests a cooperative
  engagement, consider this an expression of interest but in a different context. Output
  "Interested".
  Meeting Arrangements:
  If there's mention of arranging a future meeting or a link to a scheduling tool is provided,
  output "Meeting booked".
  If the email discusses a previously completed meeting, output "Meeting completed".
  Conclusive Actions:
  For clear affirmations of a deal or commitment to a purchase, output "Won".
  For definite communication of selecting another service or discontinuing the interaction,
  output "Lost".
  Logistical Communications:
  For automated replies indicating the recipient is out of office, output "Out of office".
  For delivery failure notifications or other non ​human system responses, output "Other".
`;
