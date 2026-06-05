# SuccessAI Backend — Feature Notes

## Modules

### Auth

Handles user registration, login, logout, password management, and two-factor authentication. A separate registration flow supports a short-duration free trial where the workspace plan is activated automatically on sign-up. The following code is not present in this repository: Intercom user creation with rollback on failure, workspace plan existence guard, and trial activation that sets `availTrialPlan` and `freeTrialExpiresAt` on the workspace plan document.

---

### User

Manages user profile data, email changes, password updates, and workspace details. Includes onboarding data collection and in-app tour progress tracking. The following code is not present in this repository: accepted enum arrays for `role`, `industry`, `companySize`, and `referralSource` in the onboarding validator; accepted tour name enum in the tour update validator; onboarding sub-document field mapping in `saveOnboardingData`; and the valid tour name list with rejection guard in `updateTourProgress`.

---

### Tag

Provides workspace-scoped label tags. Tag creation prevents inserting a duplicate label within the same workspace. The following code is not present in this repository: the duplicate label check before insert in `createTags`, and the duplicate-message response branch in the `createTag` controller.

---

### Warmup

Runs email warm-up campaigns and manages a workspace blocklist. The blocklist supports manual entry and bulk import. The following code is not present in this repository: the Google Sheets import branch in `addBlocklist` (including the `csv-parser` and `ImportType` imports), and the entire `parseCSVFile` helper function.

---

### Campaigns

Manages outbound email campaigns including AI-assisted email composition. Write and optimize operations consume AI writer credits from the workspace plan. The following code is not present in this repository: the AI writer credit balance guard and credit deduction in `getEmailBody` and `optimizeEmailBody`, the `formatGeneratedPlaceholders` post-processing call in `getEmailBody`, and the entire `formatGeneratedPlaceholders` function along with its `VARIABLE_PLACEHOLDER_REGEX` constant.

---

### Integration

Connects SuccessAI to external tools via webhooks, Zapier, and HubSpot. The following code is not present in this repository: the Zapier data-enrichment action route and its validator import.

---

### Billing

Manages Stripe subscriptions, add-ons, payment methods, and invoices. The following code is not present in this repository: the entire body of `hasActiveAccess` (trial and subscription expiry checks); the third payment method source check in `hasPaymentMethod` (listing attached payment methods via the Stripe API); and the entire filtering and accumulation loop inside `sumActiveAddonCredits`.

---

### WorkSpaces

Handles workspace creation, updates, deletion, and member management including team invitations. The following code is not present in this repository: the pending-invitation resend branch and accepted-member early return in `sendInvitation`, and the Intercom onboarding attribute update called asynchronously after an invitation is sent.

---

### Lists

Manages lead lists, variable editing, and Google Sheets sync. Auto-sync limits are enforced per subscription tier. The following code is not present in this repository: the plan ID environment variable arrays for starter, growth, and infinity tiers, and the if-chain in `getAutoSyncLimit` that maps those plan IDs to limits of 1, 10, and 1000 respectively.

---

### DNS

Checks domain health by evaluating SPF, DMARC, DKIM, and MX records. The following evaluation logic is not present in this repository: the full implementations of `evaluateSpfStatus` (v=spf1 presence check and strict `-all` policy enforcement), `evaluateDmarcStatus` (p= policy tag extraction with quarantine/reject/none handling), and `evaluateDkimStatus` (selector known check and DKIM record presence). These three functions return a static inconclusive result in this repository.

---

### Two-Factor Authentication (TFA)

Sends a one-time code to the user's email and verifies it on submission. The following code is not present in this repository: the TFA session token generation step in `verifyCode` — after successful code verification, the function currently returns nothing instead of generating and returning a session token via the token service.

---

### MultiChannel (LinkedIn)

Manages LinkedIn account connections via Unipile and tracks daily and weekly outreach activity counts to enforce rate limits. The following code is not present in this repository: the full implementations of `getTodayActivityCount` and `getPastWeekActivityCount` — both functions currently return 0 instead of querying the campaign activity collection with UTC day and week date windows.
