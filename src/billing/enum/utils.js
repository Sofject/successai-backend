import { Resend } from "resend";
import rollbar from "../../common/utils/rollbar.js";

export function generateRandomPassword(length) {
  const charset =
    "!@#$%^&*()-_+=<>?ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  let password = "";
  for (let i = 0; i < length; i++) {
    const randomIndex = Math.floor(Math.random() * charset.length);
    password += charset[randomIndex];
  }
  return password;
}

export async function sendWelcomeEmail(email, password, name) {
  const template = `
   <!DOCTYPE html>
    <html>
  <head>
    <meta content="text/html; charset=utf-8" http-equiv="Content-Type" />
    <meta name="viewport" content="width=device-width" />
    <meta name="format-detection" content="telephone=no" />
    <style type="text/css" data-premailer="ignore">
      #outlook a {
        padding: 0;
      }
      body {
        -webkit-text-size-adjust: none;
        -ms-text-size-adjust: none;
        font-weight: 400;
        margin: 0;
        padding: 0;
      }
      .ReadMsgBody {
        width: 100%;
      }
      .ExternalClass {
        width: 100%;
      }
      img {
        border: 0;
        max-width: 100%;
        height: auto;
        outline: none;
        display: inline-block;
        margin: 0;
        padding: 0;
        text-decoration: none;
        line-height: 100%;
      }
      #backgroundTable {
        height: 100% !important;
        margin: 0;
        padding: 0;
        width: 100% !important;
      }
      table {
  font-family: arial, sans-serif;
  border-collapse: collapse;
  width: 100%;
}


tr:nth-child(even) {
  background-color: #dddddd;
}
    </style>

    <!-- Main styles -->

    <style type="text/css">
      /**
   * Generic
   */

      .main {
        font-family: Helvetica, Arial, sans-serif;
        letter-spacing: 0;
      }

      .main .main-td {
        padding: 40px 60px;
        border: 1px solid #dddddd;
        box-shadow: 0 1px 3px 0 rgba(0, 0, 0, 0.05);
        border-radius: 2px;
      }

      table {
        border-spacing: 0;
        border-collapse: separate;
        table-layout: fixed;
      }

      td {
        font-size: 16px;
        padding: 0;
        font-family: Helvetica, Arial, sans-serif;
      }

      a {
        border: none;
        outline: none !important;
      }

      /**
   * Header
   */

      .header td img {
        padding: 15px 0 30px;
        text-align: left;
      }

      .header .logo {
        text-align: left;
      }

      /**
   * Content
   */

      .content-td {
        font-size: 15px;
        line-height: 22px;
        padding: 0;
        color: #525252;
      }

      .content-td > :first-child {
        margin-top: 0;
      }

      .content-td h1 {
        font-size: 26px;
        line-height: 33px;
        color: #282f33;
        margin-bottom: 7px;
        margin-top: 30px;
        font-weight: normal;
      }

      .content-td h2 {
        font-size: 18px;
        font-weight: bold;
        color: #282f33;
        margin-top: 30px;
        margin-bottom: 7px;
      }

      .content-td h1 + h2 {
        margin-top: 0px !important;
      }

      .content-td h2 + h1 {
        margin-top: 0px !important;
      }

      .content-td h3,
      .content-td h4,
      .content-td h5 {
        font-size: 16px;
        font-weight: bold;
        margin-bottom: 5px;
      }

      .content-td p {
        margin: 0 0 17px 0;
        line-height: 1.5;
      }

      .content-td p img,
      .content-td h1 img,
      .content-td h2 img,
      .content-td li img,
      .content-td .intercom-h2b-button img {
        margin: 0;
        padding: 0;
      }

      .content-td p.intro {
        font-size: 20px;
        line-height: 30px;
      }

      .content-td blockquote {
        margin: 40px 0;
        font-style: italic;
        color: #8c8c8c;
        font-size: 18px;
        text-align: center;
        padding: 0 30px;
        font-family: Georgia, sans-serif;
        quotes: none;
      }

      .content-td blockquote a {
        color: #8c8c8c;
      }

      .content-td ul {
        list-style: disc;
        margin: 0 0 20px 40px;
        padding: 0;
      }

      .content-td ol {
        list-style: decimal;
        margin: 0 0 20px 40px;
        padding: 0;
      }

      .content-td img {
        max-width: 100%;
        margin: 0;
      }

      .content-td .intercom-container {
        margin-bottom: 16px;
      }

      .content-td div.intercom-container {
        margin-bottom: 17px;
        margin-top: 17px;
        line-height: 0;
      }

      .content-td hr {
        border: none;
        border-top: 1px solid #ddd;
        margin: 50px 30% 50px 30%;
      }

      .content-td table {
        border-collapse: collapse;
        border-spacing: 0;
        margin-bottom: 20px;
      }

      .content-td td,
      .content-td th {
        padding: 5px 7px;
        border: 1px solid #dadada;
        text-align: left;
        vertical-align: top;
      }

      .content-td th {
        font-weight: bold;
        background: #f6f6f6;
      }

      .content-td a {
        color: #1251ba;
      }

      .content td.content-td table.intercom-container {
        margin: 17px 0;
      }
      .content td.content-td table.intercom-container.intercom-align-center {
        margin-left: auto;
        margin-right: auto;
      }

      .content td.content-td table.intercom-container td {
        background-color: #4eb557;
        padding: 12px 35px;
        border-radius: 3px;
        font-family: Helvetica, Arial, sans-serif;
        margin: 0;
        border: none;
      }

      .content td.content-td table.intercom-container .intercom-h2b-button {
        display: inline-block;
        color: white;
        font-weight: bold;
        font-size: 14px;
        text-decoration: none;
        background-color: #4eb557;
        border: none !important;
        border-radius: 3px;
      }

      /**/
      .content-td pre {
        margin: 0 0 10px;
        padding: 10px;
        background-color: #f5f5f5;
        overflow: auto;
      }

      .content-td pre code {
        font-family: Courier, monospace;
        font-size: 14px;
        line-height: 1.4;
        white-space: nowrap;
      }

      .footer-td {
        text-align: center;
        padding: 21px 30px 15px;
      }

      .footer-td p,
      .footer-td a {
        font-size: 12px;
        color: #b7b7b7;
        text-decoration: none;
        font-weight: 300;
      }

      .footer-td p {
        margin: 0 0 6px 0;
      }

      .footer-td p.address {
        margin-top: 9px;
        line-height: 1.5em;
      }

      .footer-td p.powered-by {
        margin-top: 18px;
      }

      .footer-td p.unsub {
        margin: 0;
      }

      .footer .unsub a {
        text-decoration: underline;
        display: block;
        margin: 12px 0 0;
      }

      p.unsub a {
        text-decoration: underline;
      }

      .footer-td p.powered-by a {
        font-weight: bold;
      }

      .footer-td textarea {
        text-decoration: none;
        font-size: 12px;
        color: #b7b7b7;
        font-family: Helvetica, Arial, sans-serif;
        padding: 9px 0;
        font-weight: 300;
        line-height: normal;
      }

      a.intercom-h2b-button {
        background-color: #4eb557;
        font-size: 14px;
        color: #fff;
        font-weight: bold;
        border-radius: 3px;
        display: inline-block;
        text-decoration: none;
      }

      table.intercom-container td > a.intercom-h2b-button {
        padding: 0px;
      }
    </style>

    <!-- Responsive-->
    <style type="text/css" data-premailer="ignore">
      @media screen and (max-width: 595px) {
        body {
          padding: 10px !important;
        }
        .main {
          width: 100% !important;
        }
        .main .main-td {
          padding: 20px !important;
        }
        .header td {
          text-align: center;
        }
      }

      .content-td blockquote + * {
        margin-top: 20px !important;
      }

      .ExternalClass .content-td h1 {
        padding: 20px 0 !important;
      }

      .ExternalClass .content-td h2 {
        padding: 0 0 5px !important;
      }

      .ExternalClass .content-td p {
        padding: 10px 0 !important;
      }

      .ExternalClass .content-td .intercom-container {
        padding: 5px 0 !important;
      }

      .ExternalClass .content-td hr + * {
        padding-top: 30px !important;
      }

      .ExternalClass .content-td ol,
      .ExternalClass .content-td ul {
        padding: 0 0 20px 40px !important;
        margin: 0 !important;
      }

      .ExternalClass .content-td ol li,
      .ExternalClass .content-td ul li {
        padding: 3px 0 !important;
        margin: 0 !important;
      }

      .ExternalClass table .footer-td p {
        padding: 0 0 6px 0 !important;
        margin: 0 !important;
      }

      .ExternalClass table .footer-td p.powered-by,
      .ExternalClass table .footer-td p.unsub {
        padding-top: 15px;
      }
    </style>

    <style type="text/css">
      .intercom-align-right {
        text-align: right !important;
      }
      .intercom-align-center {
        text-align: center !important;
      }
      .intercom-align-left {
        text-align: left !important;
      }
      /* Over-ride for RTL */
      .right-to-left .intercom-align-right {
        text-align: left !important;
      }
      .right-to-left .intercom-align-left {
        text-align: right !important;
      }
      .right-to-left .intercom-align-left {
        text-align: right !important;
      }
      .right-to-left li {
        text-align: right !important;
        direction: rtl;
      }
      .right-to-left .intercom-align-left img,
      .right-to-left .intercom-align-left .intercom-h2b-button {
        margin-left: 0 !important;
      }
      .intercom-attachment,
      .intercom-attachments,
      .intercom-attachments td,
      .intercom-attachments th,
      .intercom-attachments tr,
      .intercom-attachments tbody,
      .intercom-attachments .icon,
      .intercom-attachments .icon img {
        border: none !important;
        box-shadow: none !important;
        padding: 0 !important;
        margin: 0 !important;
      }
      .intercom-attachments {
        margin: 10px 0 !important;
      }
      .intercom-attachments .icon,
      .intercom-attachments .icon img {
        width: 16px !important;
        height: 16px !important;
      }
      .intercom-attachments .icon {
        padding-right: 5px !important;
      }
      .intercom-attachment {
        display: inline-block !important;
        margin-bottom: 5px !important;
      }

      .intercom-interblocks-content-card {
        width: 334px !important;
        max-height: 136px !important;
        max-width: 100% !important;
        overflow: hidden !important;
        border-radius: 20px !important;
        font-size: 16px !important;
        border: 1px solid #e0e0e0 !important;
      }

      .intercom-interblocks-link,
      .intercom-interblocks-article-card {
        text-decoration: none !important;
      }

      .intercom-interblocks-article-text {
        width: 77.5% !important;
        float: right !important;
        background-color: #fff !important;
      }

      .intercom-interblocks-link-title,
      .intercom-interblocks-article-title {
        color: #519dd4 !important;
        font-size: 15px !important;
        margin: 16px 18px 12px !important;
        line-height: 1.3em !important;
        overflow: hidden !important;
      }

      .intercom-interblocks-link-description,
      .intercom-interblocks-article-body {
        margin: 0 18px 12px !important;
        font-size: 14px !important;
        color: #65757c !important;
        line-height: 1.3em !important;
      }

      .intercom-interblocks-link-author,
      .intercom-interblocks-article-author {
        margin: 10px 15px !important;
        height: 24px !important;
        line-height: normal !important;
      }

      .intercom-interblocks-link-author-avatar,
      .intercom-interblocks-article-author-avatar {
        width: 16px !important;
        height: 16px !important;
        display: inline-block !important;
        vertical-align: middle !important;
        float: left;
        margin-right: 5px;
      }

      .intercom-interblocks-link-author-avatar-image,
      .intercom-interblocks-article-author-avatar-image {
        width: 16px !important;
        height: 16px !important;
        border-radius: 50% !important;
        margin: 0 !important;
        vertical-align: top !important;
        font-size: 12px !important;
      }

      .intercom-interblocks-link-author-name,
      .intercom-interblocks-article-author-name {
        color: #74848b !important;
        margin: 0 0 0 5px !important;
        font-size: 12px !important;
        font-weight: 500 !important;
        overflow: hidden !important;
      }

      .intercom-interblocks-article-written-by {
        color: #8897a4 !important;
        margin: 1px 0 0 5px !important;
        font-size: 12px !important;
        overflow: hidden !important;
        vertical-align: middle !important;
        float: left !important;
      }
    </style>
    <title>Early Bird Access Tier Assignment</title>
  </head>

  <body style="background-color: #f9f9f9; margin: 0px; padding: 20px">
    <table
      cellspacing="0"
      border="0"
      cellpadding="0"
      align="center"
      width="595"
      bgcolor="white"
      class="main"
      style="
        border-collapse: separate;
        border-spacing: 0;
        font-family: Helvetica, Arial, sans-serif;
        letter-spacing: 0;
        table-layout: fixed;
      "
    >
      <tbody>
        <tr>
          <td
            class="main-td"
            style="
              border: 1px solid #dddddd;
              border-radius: 2px;
              box-shadow: 0 1px 3px 0 rgba(0, 0, 0, 0.05);
              font-family: Helvetica, Arial, sans-serif;
              font-size: 16px;
              padding: 40px 60px;
            "
          >
            <!-- Header -->

            <table
              width="100%"
              class="header"
              style="
                border-collapse: separate;
                border-spacing: 0;
                table-layout: fixed;
              "
            >
              <tbody>
                <tr>
                  <td
                    class="logo"
                    style="
                      font-family: Helvetica, Arial, sans-serif;
                      font-size: 16px;
                      padding: 0;
                      text-align: left;
                    "
                    align="left"
                  >
                    <img
                      src="https://res.cloudinary.com/dbxskvrgs/image/upload/v1695622925/Success.ai/Screenshot_2023-09-25_115143_brsubd.png"
                      class="featured"
                      style="padding: 15px 0 30px; text-align: left"
                    />
                  </td>
                </tr>
              </tbody>
            </table>

            <!-- Main content -->
            <table
              width="100%"
              class="content"
              style="
                border-collapse: separate;
                border-spacing: 0;
                table-layout: fixed;
              "
            >
              <tbody>
                <tr>
                  <td
                    class="content-td"
                    style="
                      color: #525252;
                      font-family: Helvetica, Arial, sans-serif;
                      font-size: 15px;
                      line-height: 22px;
                      padding: 0;
                    "
                  >
                     <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
            <h2 style="color: #333;">Your Success.ai Account Login Details</h2>
            <p>Dear ${name}</p>
            <p>We are excited to inform you that your payment for Success.ai has been successfully processed! As promised, we have generated your login credentials so you can access the platform and embark on your journey toward success.</p>
            <p>Here are your login details:</p>
            <ul>
                <li><strong>Email Address:</strong> ${email}</li>
                <li><strong>Password:</strong> ${password}</li>
            </ul>
            <p>You can now log in to Success.ai using the provided email address and password to explore the platform's features, resources, and tools designed to empower you on your path to achieving your goals.</p>
            <p>If you have any questions, encounter any issues, or need assistance with anything related to Success.ai, please don't hesitate to reach out to our support team. We are here to help you make the most out of your experience.</p>
            <p>Thank you for choosing Success.ai. We wish you all the best in your endeavors and look forward to seeing your success unfold!</p>
            <p></p>
            <br>
        </div>
                    <p
                      class="intercom-align-left"
                      style="
                        line-height: 1.5;
                        margin: 0 0 17px;
                        text-align: left !important;
                      "
                      align="left"
                    >
                      Success.ai Support<br /><a
                        href="mailto:support@success.ai"
                        target="_blank"
                        style="
                          border: none;
                          color: #1251ba;
                          outline: none !important;
                        "
                        >support@success.ai</a
                      >
                    </p>
                  </td>
                </tr>
              </tbody>
            </table>
          </td>
        </tr>
      </tbody>
    </table>
  </body>
</html>
    `;
  await sendEmail(email, "Account Created Successfully", template);
}

export async function sendWelcomeEmailLogin(email, password) {
  const template = `
   <!DOCTYPE html>
    <html>
  <head>
    <meta content="text/html; charset=utf-8" http-equiv="Content-Type" />
    <meta name="viewport" content="width=device-width" />
    <meta name="format-detection" content="telephone=no" />
    <style type="text/css" data-premailer="ignore">
      #outlook a {
        padding: 0;
      }
      body {
        -webkit-text-size-adjust: none;
        -ms-text-size-adjust: none;
        font-weight: 400;
        margin: 0;
        padding: 0;
      }
      .ReadMsgBody {
        width: 100%;
      }
      .ExternalClass {
        width: 100%;
      }
      img {
        border: 0;
        max-width: 100%;
        height: auto;
        outline: none;
        display: inline-block;
        margin: 0;
        padding: 0;
        text-decoration: none;
        line-height: 100%;
      }
      #backgroundTable {
        height: 100% !important;
        margin: 0;
        padding: 0;
        width: 100% !important;
      }
      table {
  font-family: arial, sans-serif;
  border-collapse: collapse;
  width: 100%;
}


tr:nth-child(even) {
  background-color: #dddddd;
}
    </style>

    <!-- Main styles -->

    <style type="text/css">
      /**
   * Generic
   */

      .main {
        font-family: Helvetica, Arial, sans-serif;
        letter-spacing: 0;
      }

      .main .main-td {
        padding: 40px 60px;
        border: 1px solid #dddddd;
        box-shadow: 0 1px 3px 0 rgba(0, 0, 0, 0.05);
        border-radius: 2px;
      }

      table {
        border-spacing: 0;
        border-collapse: separate;
        table-layout: fixed;
      }

      td {
        font-size: 16px;
        padding: 0;
        font-family: Helvetica, Arial, sans-serif;
      }

      a {
        border: none;
        outline: none !important;
      }

      /**
   * Header
   */

      .header td img {
        padding: 15px 0 30px;
        text-align: left;
      }

      .header .logo {
        text-align: left;
      }

      /**
   * Content
   */

      .content-td {
        font-size: 15px;
        line-height: 22px;
        padding: 0;
        color: #525252;
      }

      .content-td > :first-child {
        margin-top: 0;
      }

      .content-td h1 {
        font-size: 26px;
        line-height: 33px;
        color: #282f33;
        margin-bottom: 7px;
        margin-top: 30px;
        font-weight: normal;
      }

      .content-td h2 {
        font-size: 18px;
        font-weight: bold;
        color: #282f33;
        margin-top: 30px;
        margin-bottom: 7px;
      }

      .content-td h1 + h2 {
        margin-top: 0px !important;
      }

      .content-td h2 + h1 {
        margin-top: 0px !important;
      }

      .content-td h3,
      .content-td h4,
      .content-td h5 {
        font-size: 16px;
        font-weight: bold;
        margin-bottom: 5px;
      }

      .content-td p {
        margin: 0 0 17px 0;
        line-height: 1.5;
      }

      .content-td p img,
      .content-td h1 img,
      .content-td h2 img,
      .content-td li img,
      .content-td .intercom-h2b-button img {
        margin: 0;
        padding: 0;
      }

      .content-td p.intro {
        font-size: 20px;
        line-height: 30px;
      }

      .content-td blockquote {
        margin: 40px 0;
        font-style: italic;
        color: #8c8c8c;
        font-size: 18px;
        text-align: center;
        padding: 0 30px;
        font-family: Georgia, sans-serif;
        quotes: none;
      }

      .content-td blockquote a {
        color: #8c8c8c;
      }

      .content-td ul {
        list-style: disc;
        margin: 0 0 20px 40px;
        padding: 0;
      }

      .content-td ol {
        list-style: decimal;
        margin: 0 0 20px 40px;
        padding: 0;
      }

      .content-td img {
        max-width: 100%;
        margin: 0;
      }

      .content-td .intercom-container {
        margin-bottom: 16px;
      }

      .content-td div.intercom-container {
        margin-bottom: 17px;
        margin-top: 17px;
        line-height: 0;
      }

      .content-td hr {
        border: none;
        border-top: 1px solid #ddd;
        margin: 50px 30% 50px 30%;
      }

      .content-td table {
        border-collapse: collapse;
        border-spacing: 0;
        margin-bottom: 20px;
      }

      .content-td td,
      .content-td th {
        padding: 5px 7px;
        border: 1px solid #dadada;
        text-align: left;
        vertical-align: top;
      }

      .content-td th {
        font-weight: bold;
        background: #f6f6f6;
      }

      .content-td a {
        color: #1251ba;
      }

      .content td.content-td table.intercom-container {
        margin: 17px 0;
      }
      .content td.content-td table.intercom-container.intercom-align-center {
        margin-left: auto;
        margin-right: auto;
      }

      .content td.content-td table.intercom-container td {
        background-color: #4eb557;
        padding: 12px 35px;
        border-radius: 3px;
        font-family: Helvetica, Arial, sans-serif;
        margin: 0;
        border: none;
      }

      .content td.content-td table.intercom-container .intercom-h2b-button {
        display: inline-block;
        color: white;
        font-weight: bold;
        font-size: 14px;
        text-decoration: none;
        background-color: #4eb557;
        border: none !important;
        border-radius: 3px;
      }

      /**/
      .content-td pre {
        margin: 0 0 10px;
        padding: 10px;
        background-color: #f5f5f5;
        overflow: auto;
      }

      .content-td pre code {
        font-family: Courier, monospace;
        font-size: 14px;
        line-height: 1.4;
        white-space: nowrap;
      }

      .footer-td {
        text-align: center;
        padding: 21px 30px 15px;
      }

      .footer-td p,
      .footer-td a {
        font-size: 12px;
        color: #b7b7b7;
        text-decoration: none;
        font-weight: 300;
      }

      .footer-td p {
        margin: 0 0 6px 0;
      }

      .footer-td p.address {
        margin-top: 9px;
        line-height: 1.5em;
      }

      .footer-td p.powered-by {
        margin-top: 18px;
      }

      .footer-td p.unsub {
        margin: 0;
      }

      .footer .unsub a {
        text-decoration: underline;
        display: block;
        margin: 12px 0 0;
      }

      p.unsub a {
        text-decoration: underline;
      }

      .footer-td p.powered-by a {
        font-weight: bold;
      }

      .footer-td textarea {
        text-decoration: none;
        font-size: 12px;
        color: #b7b7b7;
        font-family: Helvetica, Arial, sans-serif;
        padding: 9px 0;
        font-weight: 300;
        line-height: normal;
      }

      a.intercom-h2b-button {
        background-color: #4eb557;
        font-size: 14px;
        color: #fff;
        font-weight: bold;
        border-radius: 3px;
        display: inline-block;
        text-decoration: none;
      }

      table.intercom-container td > a.intercom-h2b-button {
        padding: 0px;
      }
    </style>

    <!-- Responsive-->
    <style type="text/css" data-premailer="ignore">
      @media screen and (max-width: 595px) {
        body {
          padding: 10px !important;
        }
        .main {
          width: 100% !important;
        }
        .main .main-td {
          padding: 20px !important;
        }
        .header td {
          text-align: center;
        }
      }

      .content-td blockquote + * {
        margin-top: 20px !important;
      }

      .ExternalClass .content-td h1 {
        padding: 20px 0 !important;
      }

      .ExternalClass .content-td h2 {
        padding: 0 0 5px !important;
      }

      .ExternalClass .content-td p {
        padding: 10px 0 !important;
      }

      .ExternalClass .content-td .intercom-container {
        padding: 5px 0 !important;
      }

      .ExternalClass .content-td hr + * {
        padding-top: 30px !important;
      }

      .ExternalClass .content-td ol,
      .ExternalClass .content-td ul {
        padding: 0 0 20px 40px !important;
        margin: 0 !important;
      }

      .ExternalClass .content-td ol li,
      .ExternalClass .content-td ul li {
        padding: 3px 0 !important;
        margin: 0 !important;
      }

      .ExternalClass table .footer-td p {
        padding: 0 0 6px 0 !important;
        margin: 0 !important;
      }

      .ExternalClass table .footer-td p.powered-by,
      .ExternalClass table .footer-td p.unsub {
        padding-top: 15px;
      }
    </style>

    <style type="text/css">
      .intercom-align-right {
        text-align: right !important;
      }
      .intercom-align-center {
        text-align: center !important;
      }
      .intercom-align-left {
        text-align: left !important;
      }
      /* Over-ride for RTL */
      .right-to-left .intercom-align-right {
        text-align: left !important;
      }
      .right-to-left .intercom-align-left {
        text-align: right !important;
      }
      .right-to-left .intercom-align-left {
        text-align: right !important;
      }
      .right-to-left li {
        text-align: right !important;
        direction: rtl;
      }
      .right-to-left .intercom-align-left img,
      .right-to-left .intercom-align-left .intercom-h2b-button {
        margin-left: 0 !important;
      }
      .intercom-attachment,
      .intercom-attachments,
      .intercom-attachments td,
      .intercom-attachments th,
      .intercom-attachments tr,
      .intercom-attachments tbody,
      .intercom-attachments .icon,
      .intercom-attachments .icon img {
        border: none !important;
        box-shadow: none !important;
        padding: 0 !important;
        margin: 0 !important;
      }
      .intercom-attachments {
        margin: 10px 0 !important;
      }
      .intercom-attachments .icon,
      .intercom-attachments .icon img {
        width: 16px !important;
        height: 16px !important;
      }
      .intercom-attachments .icon {
        padding-right: 5px !important;
      }
      .intercom-attachment {
        display: inline-block !important;
        margin-bottom: 5px !important;
      }

      .intercom-interblocks-content-card {
        width: 334px !important;
        max-height: 136px !important;
        max-width: 100% !important;
        overflow: hidden !important;
        border-radius: 20px !important;
        font-size: 16px !important;
        border: 1px solid #e0e0e0 !important;
      }

      .intercom-interblocks-link,
      .intercom-interblocks-article-card {
        text-decoration: none !important;
      }

      .intercom-interblocks-article-text {
        width: 77.5% !important;
        float: right !important;
        background-color: #fff !important;
      }

      .intercom-interblocks-link-title,
      .intercom-interblocks-article-title {
        color: #519dd4 !important;
        font-size: 15px !important;
        margin: 16px 18px 12px !important;
        line-height: 1.3em !important;
        overflow: hidden !important;
      }

      .intercom-interblocks-link-description,
      .intercom-interblocks-article-body {
        margin: 0 18px 12px !important;
        font-size: 14px !important;
        color: #65757c !important;
        line-height: 1.3em !important;
      }

      .intercom-interblocks-link-author,
      .intercom-interblocks-article-author {
        margin: 10px 15px !important;
        height: 24px !important;
        line-height: normal !important;
      }

      .intercom-interblocks-link-author-avatar,
      .intercom-interblocks-article-author-avatar {
        width: 16px !important;
        height: 16px !important;
        display: inline-block !important;
        vertical-align: middle !important;
        float: left;
        margin-right: 5px;
      }

      .intercom-interblocks-link-author-avatar-image,
      .intercom-interblocks-article-author-avatar-image {
        width: 16px !important;
        height: 16px !important;
        border-radius: 50% !important;
        margin: 0 !important;
        vertical-align: top !important;
        font-size: 12px !important;
      }

      .intercom-interblocks-link-author-name,
      .intercom-interblocks-article-author-name {
        color: #74848b !important;
        margin: 0 0 0 5px !important;
        font-size: 12px !important;
        font-weight: 500 !important;
        overflow: hidden !important;
      }

      .intercom-interblocks-article-written-by {
        color: #8897a4 !important;
        margin: 1px 0 0 5px !important;
        font-size: 12px !important;
        overflow: hidden !important;
        vertical-align: middle !important;
        float: left !important;
      }
    </style>
    <title>Account Creation</title>
  </head>

  <body style="background-color: #f9f9f9; margin: 0px; padding: 20px">
    <table
      cellspacing="0"
      border="0"
      cellpadding="0"
      align="center"
      width="595"
      bgcolor="white"
      class="main"
      style="
        border-collapse: separate;
        border-spacing: 0;
        font-family: Helvetica, Arial, sans-serif;
        letter-spacing: 0;
        table-layout: fixed;
      "
    >
      <tbody>
        <tr>
          <td
            class="main-td"
            style="
              border: 1px solid #dddddd;
              border-radius: 2px;
              box-shadow: 0 1px 3px 0 rgba(0, 0, 0, 0.05);
              font-family: Helvetica, Arial, sans-serif;
              font-size: 16px;
              padding: 40px 60px;
            "
          >
            <!-- Header -->

            <table
              width="100%"
              class="header"
              style="
                border-collapse: separate;
                border-spacing: 0;
                table-layout: fixed;
              "
            >
              <tbody>
                <tr>
                  <td
                    class="logo"
                    style="
                      font-family: Helvetica, Arial, sans-serif;
                      font-size: 16px;
                      padding: 0;
                      text-align: left;
                    "
                    align="left"
                  >
                    <img
                      src="https://res.cloudinary.com/dbxskvrgs/image/upload/v1695622925/Success.ai/Screenshot_2023-09-25_115143_brsubd.png"
                      class="featured"
                      style="padding: 15px 0 30px; text-align: left"
                    />
                  </td>
                </tr>
              </tbody>
            </table>

            <!-- Main content -->
            <table
              width="100%"
              class="content"
              style="
                border-collapse: separate;
                border-spacing: 0;
                table-layout: fixed;
              "
            >
              <tbody>
                <tr>
                  <td
                    class="content-td"
                    style="
                      color: #525252;
                      font-family: Helvetica, Arial, sans-serif;
                      font-size: 15px;
                      line-height: 22px;
                      padding: 0;
                    "
                  >
                     <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
            <h2 style="color: #333;">Your Success.ai Account Login Details</h2>
            <p>Dear</p>
            <p>We’re thrilled to welcome you to Success.ai! Your account has been successfully created, and you’re now ready to explore the platform and start your journey toward success.</p>
            <p>Here are your login details:</p>
            <ul>
                <li><strong>Email Address:</strong> ${email}</li>
                <li><strong>Password:</strong> ${password}</li>
            </ul>
            <p>You can now log in to Success.ai using the provided email address and password to explore the platform's features, resources, and tools designed to empower you on your path to achieving your goals.</p>
            <p>If you have any questions, encounter any issues, or need assistance with anything related to Success.ai, please don't hesitate to reach out to our support team. We are here to help you make the most out of your experience.</p>
            <p>Thank you for choosing Success.ai. We wish you all the best in your endeavors and look forward to seeing your success unfold!</p>
            <p></p>
            <br>
        </div>
                    <p
                      class="intercom-align-left"
                      style="
                        line-height: 1.5;
                        margin: 0 0 17px;
                        text-align: left !important;
                      "
                      align="left"
                    >
                      Success.ai Support<br /><a
                        href="mailto:support@success.ai"
                        target="_blank"
                        style="
                          border: none;
                          color: #1251ba;
                          outline: none !important;
                        "
                        >support@success.ai</a
                      >
                    </p>
                  </td>
                </tr>
              </tbody>
            </table>
          </td>
        </tr>
      </tbody>
    </table>
  </body>
</html>
    `;
  await sendEmail(email, "Account Created Successfully", template);
}
export async function sendEarlyBirdUserAlreadyEmailExitsEmail(email, name) {
  const template = `
    <!DOCTYPE html>
    <html>
  <head>
    <meta content="text/html; charset=utf-8" http-equiv="Content-Type" />
    <meta name="viewport" content="width=device-width" />
    <meta name="format-detection" content="telephone=no" />
    <style type="text/css" data-premailer="ignore">
      #outlook a {
        padding: 0;
      }
      body {
        -webkit-text-size-adjust: none;
        -ms-text-size-adjust: none;
        font-weight: 400;
        margin: 0;
        padding: 0;
      }
      .ReadMsgBody {
        width: 100%;
      }
      .ExternalClass {
        width: 100%;
      }
      img {
        border: 0;
        max-width: 100%;
        height: auto;
        outline: none;
        display: inline-block;
        margin: 0;
        padding: 0;
        text-decoration: none;
        line-height: 100%;
      }
      #backgroundTable {
        height: 100% !important;
        margin: 0;
        padding: 0;
        width: 100% !important;
      }
    </style>

    <!-- Main styles -->

    <style type="text/css">
      /**
   * Generic
   */

      .main {
        font-family: Helvetica, Arial, sans-serif;
        letter-spacing: 0;
      }

      .main .main-td {
        padding: 40px 60px;
        border: 1px solid #dddddd;
        box-shadow: 0 1px 3px 0 rgba(0, 0, 0, 0.05);
        border-radius: 2px;
      }

      table {
        border-spacing: 0;
        border-collapse: separate;
        table-layout: fixed;
      }

      td {
        font-size: 16px;
        padding: 0;
        font-family: Helvetica, Arial, sans-serif;
      }

      a {
        border: none;
        outline: none !important;
      }

      /**
   * Header
   */

      .header td img {
        padding: 15px 0 30px;
        text-align: left;
      }

      .header .logo {
        text-align: left;
      }

      /**
   * Content
   */

      .content-td {
        font-size: 15px;
        line-height: 22px;
        padding: 0;
        color: #525252;
      }

      .content-td > :first-child {
        margin-top: 0;
      }

      .content-td h1 {
        font-size: 26px;
        line-height: 33px;
        color: #282f33;
        margin-bottom: 7px;
        margin-top: 30px;
        font-weight: normal;
      }

      .content-td h2 {
        font-size: 18px;
        font-weight: bold;
        color: #282f33;
        margin-top: 30px;
        margin-bottom: 7px;
      }

      .content-td h1 + h2 {
        margin-top: 0px !important;
      }

      .content-td h2 + h1 {
        margin-top: 0px !important;
      }

      .content-td h3,
      .content-td h4,
      .content-td h5 {
        font-size: 16px;
        font-weight: bold;
        margin-bottom: 5px;
      }

      .content-td p {
        margin: 0 0 17px 0;
        line-height: 1.5;
      }

      .content-td p img,
      .content-td h1 img,
      .content-td h2 img,
      .content-td li img,
      .content-td .intercom-h2b-button img {
        margin: 0;
        padding: 0;
      }

      .content-td p.intro {
        font-size: 20px;
        line-height: 30px;
      }

      .content-td blockquote {
        margin: 40px 0;
        font-style: italic;
        color: #8c8c8c;
        font-size: 18px;
        text-align: center;
        padding: 0 30px;
        font-family: Georgia, sans-serif;
        quotes: none;
      }

      .content-td blockquote a {
        color: #8c8c8c;
      }

      .content-td ul {
        list-style: disc;
        margin: 0 0 20px 40px;
        padding: 0;
      }

      .content-td ol {
        list-style: decimal;
        margin: 0 0 20px 40px;
        padding: 0;
      }

      .content-td img {
        max-width: 100%;
        margin: 0;
      }

      .content-td .intercom-container {
        margin-bottom: 16px;
      }

      .content-td div.intercom-container {
        margin-bottom: 17px;
        margin-top: 17px;
        line-height: 0;
      }

      .content-td hr {
        border: none;
        border-top: 1px solid #ddd;
        margin: 50px 30% 50px 30%;
      }

      .content-td table {
        border-collapse: collapse;
        border-spacing: 0;
        margin-bottom: 20px;
      }

      .content-td td,
      .content-td th {
        padding: 5px 7px;
        border: 1px solid #dadada;
        text-align: left;
        vertical-align: top;
      }

      .content-td th {
        font-weight: bold;
        background: #f6f6f6;
      }

      .content-td a {
        color: #1251ba;
      }

      .content td.content-td table.intercom-container {
        margin: 17px 0;
      }
      .content td.content-td table.intercom-container.intercom-align-center {
        margin-left: auto;
        margin-right: auto;
      }

      .content td.content-td table.intercom-container td {
        background-color: #4eb557;
        padding: 12px 35px;
        border-radius: 3px;
        font-family: Helvetica, Arial, sans-serif;
        margin: 0;
        border: none;
      }

      .content td.content-td table.intercom-container .intercom-h2b-button {
        display: inline-block;
        color: white;
        font-weight: bold;
        font-size: 14px;
        text-decoration: none;
        background-color: #4eb557;
        border: none !important;
        border-radius: 3px;
      }

      /**/
      .content-td pre {
        margin: 0 0 10px;
        padding: 10px;
        background-color: #f5f5f5;
        overflow: auto;
      }

      .content-td pre code {
        font-family: Courier, monospace;
        font-size: 14px;
        line-height: 1.4;
        white-space: nowrap;
      }

      .footer-td {
        text-align: center;
        padding: 21px 30px 15px;
      }

      .footer-td p,
      .footer-td a {
        font-size: 12px;
        color: #b7b7b7;
        text-decoration: none;
        font-weight: 300;
      }

      .footer-td p {
        margin: 0 0 6px 0;
      }

      .footer-td p.address {
        margin-top: 9px;
        line-height: 1.5em;
      }

      .footer-td p.powered-by {
        margin-top: 18px;
      }

      .footer-td p.unsub {
        margin: 0;
      }

      .footer .unsub a {
        text-decoration: underline;
        display: block;
        margin: 12px 0 0;
      }

      p.unsub a {
        text-decoration: underline;
      }

      .footer-td p.powered-by a {
        font-weight: bold;
      }

      .footer-td textarea {
        text-decoration: none;
        font-size: 12px;
        color: #b7b7b7;
        font-family: Helvetica, Arial, sans-serif;
        padding: 9px 0;
        font-weight: 300;
        line-height: normal;
      }

      a.intercom-h2b-button {
        background-color: #4eb557;
        font-size: 14px;
        color: #fff;
        font-weight: bold;
        border-radius: 3px;
        display: inline-block;
        text-decoration: none;
      }

      table.intercom-container td > a.intercom-h2b-button {
        padding: 0px;
      }
    </style>

    <!-- Responsive-->
    <style type="text/css" data-premailer="ignore">
      @media screen and (max-width: 595px) {
        body {
          padding: 10px !important;
        }
        .main {
          width: 100% !important;
        }
        .main .main-td {
          padding: 20px !important;
        }
        .header td {
          text-align: center;
        }
      }

      .content-td blockquote + * {
        margin-top: 20px !important;
      }

      .ExternalClass .content-td h1 {
        padding: 20px 0 !important;
      }

      .ExternalClass .content-td h2 {
        padding: 0 0 5px !important;
      }

      .ExternalClass .content-td p {
        padding: 10px 0 !important;
      }

      .ExternalClass .content-td .intercom-container {
        padding: 5px 0 !important;
      }

      .ExternalClass .content-td hr + * {
        padding-top: 30px !important;
      }

      .ExternalClass .content-td ol,
      .ExternalClass .content-td ul {
        padding: 0 0 20px 40px !important;
        margin: 0 !important;
      }

      .ExternalClass .content-td ol li,
      .ExternalClass .content-td ul li {
        padding: 3px 0 !important;
        margin: 0 !important;
      }

      .ExternalClass table .footer-td p {
        padding: 0 0 6px 0 !important;
        margin: 0 !important;
      }

      .ExternalClass table .footer-td p.powered-by,
      .ExternalClass table .footer-td p.unsub {
        padding-top: 15px;
      }
    </style>

    <style type="text/css">
      .intercom-align-right {
        text-align: right !important;
      }
      .intercom-align-center {
        text-align: center !important;
      }
      .intercom-align-left {
        text-align: left !important;
      }
      /* Over-ride for RTL */
      .right-to-left .intercom-align-right {
        text-align: left !important;
      }
      .right-to-left .intercom-align-left {
        text-align: right !important;
      }
      .right-to-left .intercom-align-left {
        text-align: right !important;
      }
      .right-to-left li {
        text-align: right !important;
        direction: rtl;
      }
      .right-to-left .intercom-align-left img,
      .right-to-left .intercom-align-left .intercom-h2b-button {
        margin-left: 0 !important;
      }
      .intercom-attachment,
      .intercom-attachments,
      .intercom-attachments td,
      .intercom-attachments th,
      .intercom-attachments tr,
      .intercom-attachments tbody,
      .intercom-attachments .icon,
      .intercom-attachments .icon img {
        border: none !important;
        box-shadow: none !important;
        padding: 0 !important;
        margin: 0 !important;
      }
      .intercom-attachments {
        margin: 10px 0 !important;
      }
      .intercom-attachments .icon,
      .intercom-attachments .icon img {
        width: 16px !important;
        height: 16px !important;
      }
      .intercom-attachments .icon {
        padding-right: 5px !important;
      }
      .intercom-attachment {
        display: inline-block !important;
        margin-bottom: 5px !important;
      }

      .intercom-interblocks-content-card {
        width: 334px !important;
        max-height: 136px !important;
        max-width: 100% !important;
        overflow: hidden !important;
        border-radius: 20px !important;
        font-size: 16px !important;
        border: 1px solid #e0e0e0 !important;
      }

      .intercom-interblocks-link,
      .intercom-interblocks-article-card {
        text-decoration: none !important;
      }

      .intercom-interblocks-article-text {
        width: 77.5% !important;
        float: right !important;
        background-color: #fff !important;
      }

      .intercom-interblocks-link-title,
      .intercom-interblocks-article-title {
        color: #519dd4 !important;
        font-size: 15px !important;
        margin: 16px 18px 12px !important;
        line-height: 1.3em !important;
        overflow: hidden !important;
      }

      .intercom-interblocks-link-description,
      .intercom-interblocks-article-body {
        margin: 0 18px 12px !important;
        font-size: 14px !important;
        color: #65757c !important;
        line-height: 1.3em !important;
      }

      .intercom-interblocks-link-author,
      .intercom-interblocks-article-author {
        margin: 10px 15px !important;
        height: 24px !important;
        line-height: normal !important;
      }

      .intercom-interblocks-link-author-avatar,
      .intercom-interblocks-article-author-avatar {
        width: 16px !important;
        height: 16px !important;
        display: inline-block !important;
        vertical-align: middle !important;
        float: left;
        margin-right: 5px;
      }

      .intercom-interblocks-link-author-avatar-image,
      .intercom-interblocks-article-author-avatar-image {
        width: 16px !important;
        height: 16px !important;
        border-radius: 50% !important;
        margin: 0 !important;
        vertical-align: top !important;
        font-size: 12px !important;
      }

      .intercom-interblocks-link-author-name,
      .intercom-interblocks-article-author-name {
        color: #74848b !important;
        margin: 0 0 0 5px !important;
        font-size: 12px !important;
        font-weight: 500 !important;
        overflow: hidden !important;
      }

      .intercom-interblocks-article-written-by {
        color: #8897a4 !important;
        margin: 1px 0 0 5px !important;
        font-size: 12px !important;
        overflow: hidden !important;
        vertical-align: middle !important;
        float: left !important;
      }
    </style>
    <title>Early Bird Access Tier Assignment</title>
  </head>

  <body style="background-color: #f9f9f9; margin: 0px; padding: 20px">
    <table
      cellspacing="0"
      border="0"
      cellpadding="0"
      align="center"
      width="595"
      bgcolor="white"
      class="main"
      style="
        border-collapse: separate;
        border-spacing: 0;
        font-family: Helvetica, Arial, sans-serif;
        letter-spacing: 0;
        table-layout: fixed;
      "
    >
      <tbody>
        <tr>
          <td
            class="main-td"
            style="
              border: 1px solid #dddddd;
              border-radius: 2px;
              box-shadow: 0 1px 3px 0 rgba(0, 0, 0, 0.05);
              font-family: Helvetica, Arial, sans-serif;
              font-size: 16px;
              padding: 40px 60px;
            "
          >
            <!-- Header -->

            <table
              width="100%"
              class="header"
              style="
                border-collapse: separate;
                border-spacing: 0;
                table-layout: fixed;
              "
            >
              <tbody>
                <tr>
                  <td
                    class="logo"
                    style="
                      font-family: Helvetica, Arial, sans-serif;
                      font-size: 16px;
                      padding: 0;
                      text-align: left;
                    "
                    align="left"
                  >
                    <img
                      src="https://res.cloudinary.com/dbxskvrgs/image/upload/v1695622925/Success.ai/Screenshot_2023-09-25_115143_brsubd.png"
                      class="featured"
                      style="padding: 15px 0 30px; text-align: left"
                    />
                  </td>
                </tr>
              </tbody>
            </table>

            <!-- Main content -->
            <table
              width="100%"
              class="content"
              style="
                border-collapse: separate;
                border-spacing: 0;
                table-layout: fixed;
              "
            >
              <tbody>
                <tr>
                  <td
                    class="content-td"
                    style="
                      color: #525252;
                      font-family: Helvetica, Arial, sans-serif;
                      font-size: 15px;
                      line-height: 22px;
                      padding: 0;
                    "
                  >
                    <p
                      class="intercom-align-left"
                      style="
                        line-height: 1.5;
                        margin: 0 0 17px;
                        text-align: left !important;
                      "
                      align="left"
                    >
                      Hi ${name}
                    </p>
                    <p
                      class="intercom-align-left"
                      style="
                        line-height: 1.5;
                        margin: 0 0 17px;
                        text-align: left !important;
                      "
                      align="left"
                    >
                    We're pleased to inform you that a plan has been successfully activated for your account associated with the email address ${email}.
                    If you have any questions or would like to make changes to your plan, please contact our administration team.
                    We're here to assist you with any adjustments you may need.

                    </p>
                    <p
                      class="intercom-align-left"
                      style="
                        line-height: 1.5;
                        margin: 0 0 17px;
                        text-align: left !important;
                      "
                      align="left"
                    >
                      If you did not registered to Success.ai, please ignore
                      this e-mail.
                    </p>
                    <p
                      class="intercom-align-left"
                      style="
                        line-height: 1.5;
                        margin: 0 0 17px;
                        text-align: left !important;
                      "
                      align="left"
                    >
                      Success.ai Support<br /><a
                        href="mailto:support@success.ai"
                        target="_blank"
                        style="
                          border: none;
                          color: #1251ba;
                          outline: none !important;
                        "
                        >support@success.ai</a
                      >
                    </p>
                  </td>
                </tr>
              </tbody>
            </table>
          </td>
        </tr>
      </tbody>
    </table>
  </body>
</html>

    `;

  await sendEmail(email, "Account Already Exists", template);
}
export async function sendExistingUserPlanAssingedEmail(email, name, plan) {
  const template = `
    <!DOCTYPE html>
    <html>
  <head>
    <meta content="text/html; charset=utf-8" http-equiv="Content-Type" />
    <meta name="viewport" content="width=device-width" />
    <meta name="format-detection" content="telephone=no" />
    <style type="text/css" data-premailer="ignore">
      #outlook a {
        padding: 0;
      }
      body {
        -webkit-text-size-adjust: none;
        -ms-text-size-adjust: none;
        font-weight: 400;
        margin: 0;
        padding: 0;
      }
      .ReadMsgBody {
        width: 100%;
      }
      .ExternalClass {
        width: 100%;
      }
      img {
        border: 0;
        max-width: 100%;
        height: auto;
        outline: none;
        display: inline-block;
        margin: 0;
        padding: 0;
        text-decoration: none;
        line-height: 100%;
      }
      #backgroundTable {
        height: 100% !important;
        margin: 0;
        padding: 0;
        width: 100% !important;
      }
    </style>

    <!-- Main styles -->

    <style type="text/css">
      /**
   * Generic
   */

      .main {
        font-family: Helvetica, Arial, sans-serif;
        letter-spacing: 0;
      }

      .main .main-td {
        padding: 40px 60px;
        border: 1px solid #dddddd;
        box-shadow: 0 1px 3px 0 rgba(0, 0, 0, 0.05);
        border-radius: 2px;
      }

      table {
        border-spacing: 0;
        border-collapse: separate;
        table-layout: fixed;
      }

      td {
        font-size: 16px;
        padding: 0;
        font-family: Helvetica, Arial, sans-serif;
      }

      a {
        border: none;
        outline: none !important;
      }

      /**
   * Header
   */

      .header td img {
        padding: 15px 0 30px;
        text-align: left;
      }

      .header .logo {
        text-align: left;
      }

      /**
   * Content
   */

      .content-td {
        font-size: 15px;
        line-height: 22px;
        padding: 0;
        color: #525252;
      }

      .content-td > :first-child {
        margin-top: 0;
      }

      .content-td h1 {
        font-size: 26px;
        line-height: 33px;
        color: #282f33;
        margin-bottom: 7px;
        margin-top: 30px;
        font-weight: normal;
      }

      .content-td h2 {
        font-size: 18px;
        font-weight: bold;
        color: #282f33;
        margin-top: 30px;
        margin-bottom: 7px;
      }

      .content-td h1 + h2 {
        margin-top: 0px !important;
      }

      .content-td h2 + h1 {
        margin-top: 0px !important;
      }

      .content-td h3,
      .content-td h4,
      .content-td h5 {
        font-size: 16px;
        font-weight: bold;
        margin-bottom: 5px;
      }

      .content-td p {
        margin: 0 0 17px 0;
        line-height: 1.5;
      }

      .content-td p img,
      .content-td h1 img,
      .content-td h2 img,
      .content-td li img,
      .content-td .intercom-h2b-button img {
        margin: 0;
        padding: 0;
      }

      .content-td p.intro {
        font-size: 20px;
        line-height: 30px;
      }

      .content-td blockquote {
        margin: 40px 0;
        font-style: italic;
        color: #8c8c8c;
        font-size: 18px;
        text-align: center;
        padding: 0 30px;
        font-family: Georgia, sans-serif;
        quotes: none;
      }

      .content-td blockquote a {
        color: #8c8c8c;
      }

      .content-td ul {
        list-style: disc;
        margin: 0 0 20px 40px;
        padding: 0;
      }

      .content-td ol {
        list-style: decimal;
        margin: 0 0 20px 40px;
        padding: 0;
      }

      .content-td img {
        max-width: 100%;
        margin: 0;
      }

      .content-td .intercom-container {
        margin-bottom: 16px;
      }

      .content-td div.intercom-container {
        margin-bottom: 17px;
        margin-top: 17px;
        line-height: 0;
      }

      .content-td hr {
        border: none;
        border-top: 1px solid #ddd;
        margin: 50px 30% 50px 30%;
      }

      .content-td table {
        border-collapse: collapse;
        border-spacing: 0;
        margin-bottom: 20px;
      }

      .content-td td,
      .content-td th {
        padding: 5px 7px;
        border: 1px solid #dadada;
        text-align: left;
        vertical-align: top;
      }

      .content-td th {
        font-weight: bold;
        background: #f6f6f6;
      }

      .content-td a {
        color: #1251ba;
      }

      .content td.content-td table.intercom-container {
        margin: 17px 0;
      }
      .content td.content-td table.intercom-container.intercom-align-center {
        margin-left: auto;
        margin-right: auto;
      }

      .content td.content-td table.intercom-container td {
        background-color: #4eb557;
        padding: 12px 35px;
        border-radius: 3px;
        font-family: Helvetica, Arial, sans-serif;
        margin: 0;
        border: none;
      }

      .content td.content-td table.intercom-container .intercom-h2b-button {
        display: inline-block;
        color: white;
        font-weight: bold;
        font-size: 14px;
        text-decoration: none;
        background-color: #4eb557;
        border: none !important;
        border-radius: 3px;
      }

      /**/
      .content-td pre {
        margin: 0 0 10px;
        padding: 10px;
        background-color: #f5f5f5;
        overflow: auto;
      }

      .content-td pre code {
        font-family: Courier, monospace;
        font-size: 14px;
        line-height: 1.4;
        white-space: nowrap;
      }

      .footer-td {
        text-align: center;
        padding: 21px 30px 15px;
      }

      .footer-td p,
      .footer-td a {
        font-size: 12px;
        color: #b7b7b7;
        text-decoration: none;
        font-weight: 300;
      }

      .footer-td p {
        margin: 0 0 6px 0;
      }

      .footer-td p.address {
        margin-top: 9px;
        line-height: 1.5em;
      }

      .footer-td p.powered-by {
        margin-top: 18px;
      }

      .footer-td p.unsub {
        margin: 0;
      }

      .footer .unsub a {
        text-decoration: underline;
        display: block;
        margin: 12px 0 0;
      }

      p.unsub a {
        text-decoration: underline;
      }

      .footer-td p.powered-by a {
        font-weight: bold;
      }

      .footer-td textarea {
        text-decoration: none;
        font-size: 12px;
        color: #b7b7b7;
        font-family: Helvetica, Arial, sans-serif;
        padding: 9px 0;
        font-weight: 300;
        line-height: normal;
      }

      a.intercom-h2b-button {
        background-color: #4eb557;
        font-size: 14px;
        color: #fff;
        font-weight: bold;
        border-radius: 3px;
        display: inline-block;
        text-decoration: none;
      }

      table.intercom-container td > a.intercom-h2b-button {
        padding: 0px;
      }
    </style>

    <!-- Responsive-->
    <style type="text/css" data-premailer="ignore">
      @media screen and (max-width: 595px) {
        body {
          padding: 10px !important;
        }
        .main {
          width: 100% !important;
        }
        .main .main-td {
          padding: 20px !important;
        }
        .header td {
          text-align: center;
        }
      }

      .content-td blockquote + * {
        margin-top: 20px !important;
      }

      .ExternalClass .content-td h1 {
        padding: 20px 0 !important;
      }

      .ExternalClass .content-td h2 {
        padding: 0 0 5px !important;
      }

      .ExternalClass .content-td p {
        padding: 10px 0 !important;
      }

      .ExternalClass .content-td .intercom-container {
        padding: 5px 0 !important;
      }

      .ExternalClass .content-td hr + * {
        padding-top: 30px !important;
      }

      .ExternalClass .content-td ol,
      .ExternalClass .content-td ul {
        padding: 0 0 20px 40px !important;
        margin: 0 !important;
      }

      .ExternalClass .content-td ol li,
      .ExternalClass .content-td ul li {
        padding: 3px 0 !important;
        margin: 0 !important;
      }

      .ExternalClass table .footer-td p {
        padding: 0 0 6px 0 !important;
        margin: 0 !important;
      }

      .ExternalClass table .footer-td p.powered-by,
      .ExternalClass table .footer-td p.unsub {
        padding-top: 15px;
      }
    </style>

    <style type="text/css">
      .intercom-align-right {
        text-align: right !important;
      }
      .intercom-align-center {
        text-align: center !important;
      }
      .intercom-align-left {
        text-align: left !important;
      }
      /* Over-ride for RTL */
      .right-to-left .intercom-align-right {
        text-align: left !important;
      }
      .right-to-left .intercom-align-left {
        text-align: right !important;
      }
      .right-to-left .intercom-align-left {
        text-align: right !important;
      }
      .right-to-left li {
        text-align: right !important;
        direction: rtl;
      }
      .right-to-left .intercom-align-left img,
      .right-to-left .intercom-align-left .intercom-h2b-button {
        margin-left: 0 !important;
      }
      .intercom-attachment,
      .intercom-attachments,
      .intercom-attachments td,
      .intercom-attachments th,
      .intercom-attachments tr,
      .intercom-attachments tbody,
      .intercom-attachments .icon,
      .intercom-attachments .icon img {
        border: none !important;
        box-shadow: none !important;
        padding: 0 !important;
        margin: 0 !important;
      }
      .intercom-attachments {
        margin: 10px 0 !important;
      }
      .intercom-attachments .icon,
      .intercom-attachments .icon img {
        width: 16px !important;
        height: 16px !important;
      }
      .intercom-attachments .icon {
        padding-right: 5px !important;
      }
      .intercom-attachment {
        display: inline-block !important;
        margin-bottom: 5px !important;
      }

      .intercom-interblocks-content-card {
        width: 334px !important;
        max-height: 136px !important;
        max-width: 100% !important;
        overflow: hidden !important;
        border-radius: 20px !important;
        font-size: 16px !important;
        border: 1px solid #e0e0e0 !important;
      }

      .intercom-interblocks-link,
      .intercom-interblocks-article-card {
        text-decoration: none !important;
      }

      .intercom-interblocks-article-text {
        width: 77.5% !important;
        float: right !important;
        background-color: #fff !important;
      }

      .intercom-interblocks-link-title,
      .intercom-interblocks-article-title {
        color: #519dd4 !important;
        font-size: 15px !important;
        margin: 16px 18px 12px !important;
        line-height: 1.3em !important;
        overflow: hidden !important;
      }

      .intercom-interblocks-link-description,
      .intercom-interblocks-article-body {
        margin: 0 18px 12px !important;
        font-size: 14px !important;
        color: #65757c !important;
        line-height: 1.3em !important;
      }

      .intercom-interblocks-link-author,
      .intercom-interblocks-article-author {
        margin: 10px 15px !important;
        height: 24px !important;
        line-height: normal !important;
      }

      .intercom-interblocks-link-author-avatar,
      .intercom-interblocks-article-author-avatar {
        width: 16px !important;
        height: 16px !important;
        display: inline-block !important;
        vertical-align: middle !important;
        float: left;
        margin-right: 5px;
      }

      .intercom-interblocks-link-author-avatar-image,
      .intercom-interblocks-article-author-avatar-image {
        width: 16px !important;
        height: 16px !important;
        border-radius: 50% !important;
        margin: 0 !important;
        vertical-align: top !important;
        font-size: 12px !important;
      }

      .intercom-interblocks-link-author-name,
      .intercom-interblocks-article-author-name {
        color: #74848b !important;
        margin: 0 0 0 5px !important;
        font-size: 12px !important;
        font-weight: 500 !important;
        overflow: hidden !important;
      }

      .intercom-interblocks-article-written-by {
        color: #8897a4 !important;
        margin: 1px 0 0 5px !important;
        font-size: 12px !important;
        overflow: hidden !important;
        vertical-align: middle !important;
        float: left !important;
      }
    </style>
  </head>

  <body style="background-color: #f9f9f9; margin: 0px; padding: 20px">
    <table
      cellspacing="0"
      border="0"
      cellpadding="0"
      align="center"
      width="595"
      bgcolor="white"
      class="main"
      style="
        border-collapse: separate;
        border-spacing: 0;
        font-family: Helvetica, Arial, sans-serif;
        letter-spacing: 0;
        table-layout: fixed;
      "
    >
      <tbody>
        <tr>
          <td
            class="main-td"
            style="
              border: 1px solid #dddddd;
              border-radius: 2px;
              box-shadow: 0 1px 3px 0 rgba(0, 0, 0, 0.05);
              font-family: Helvetica, Arial, sans-serif;
              font-size: 16px;
              padding: 40px 60px;
            "
          >
            <!-- Header -->

            <table
              width="100%"
              class="header"
              style="
                border-collapse: separate;
                border-spacing: 0;
                table-layout: fixed;
              "
            >
              <tbody>
                <tr>
                  <td
                    class="logo"
                    style="
                      font-family: Helvetica, Arial, sans-serif;
                      font-size: 16px;
                      padding: 0;
                      text-align: left;
                    "
                    align="left"
                  >
                    <img
                      src="https://res.cloudinary.com/dbxskvrgs/image/upload/v1695622925/Success.ai/Screenshot_2023-09-25_115143_brsubd.png"
                      class="featured"
                      style="padding: 15px 0 30px; text-align: left"
                    />
                  </td>
                </tr>
              </tbody>
            </table>

            <!-- Main content -->
            <table
              width="100%"
              class="content"
              style="
                border-collapse: separate;
                border-spacing: 0;
                table-layout: fixed;
              "
            >
              <tbody>
                <tr>
                  <td
                    class="content-td"
                    style="
                      color: #525252;
                      font-family: Helvetica, Arial, sans-serif;
                      font-size: 15px;
                      line-height: 22px;
                      padding: 0;
                    "
                  >
                    <p
                      class="intercom-align-left"
                      style="
                        line-height: 1.5;
                        margin: 0 0 17px;
                        text-align: left !important;
                      "
                      align="left"
                    >
                      Hi ${name}
                    </p>
                    <p
                      class="intercom-align-left"
                      style="
                        line-height: 1.5;
                        margin: 0 0 17px;
                        text-align: left !important;
                      "
                      align="left"
                    >
                    We're pleased to inform you that a ${plan} has been successfully activated for your account associated with the email address ${email}.
                    If you have any questions or would like to make changes to your plan, please contact our administration team.
                    We're here to assist you with any adjustments you may need.

                    </p>
                    <p
                      class="intercom-align-left"
                      style="
                        line-height: 1.5;
                        margin: 0 0 17px;
                        text-align: left !important;
                      "
                      align="left"
                    >
                      If you did not registered to Success.ai, please ignore
                      this e-mail.
                    </p>
                    <p
                      class="intercom-align-left"
                      style="
                        line-height: 1.5;
                        margin: 0 0 17px;
                        text-align: left !important;
                      "
                      align="left"
                    >
                      Success.ai Support<br /><a
                        href="mailto:support@success.ai"
                        target="_blank"
                        style="
                          border: none;
                          color: #1251ba;
                          outline: none !important;
                        "
                        >support@success.ai</a
                      >
                    </p>
                  </td>
                </tr>
              </tbody>
            </table>
          </td>
        </tr>
      </tbody>
    </table>
  </body>
</html>

    `;

  await sendEmail(email, "Account Created Successfully", template);
}
export async function sendSummerUserAlreadyEmailExitsEmail(
  email,
  name,
  activeLeads,
  monthlyEmails,
  aiWriterCredits,
  leadsCredits
) {
  const template = `
  <!DOCTYPE html>
    <html>
  <head>
    <meta content="text/html; charset=utf-8" http-equiv="Content-Type" />
    <meta name="viewport" content="width=device-width" />
    <meta name="format-detection" content="telephone=no" />
    <style type="text/css" data-premailer="ignore">
      #outlook a {
        padding: 0;
      }
      body {
        -webkit-text-size-adjust: none;
        -ms-text-size-adjust: none;
        font-weight: 400;
        margin: 0;
        padding: 0;
      }
      .ReadMsgBody {
        width: 100%;
      }
      .ExternalClass {
        width: 100%;
      }
      img {
        border: 0;
        max-width: 100%;
        height: auto;
        outline: none;
        display: inline-block;
        margin: 0;
        padding: 0;
        text-decoration: none;
        line-height: 100%;
      }
      #backgroundTable {
        height: 100% !important;
        margin: 0;
        padding: 0;
        width: 100% !important;
      }
      table {
  font-family: arial, sans-serif;
  border-collapse: collapse;
  width: 100%;
}


tr:nth-child(even) {
  background-color: #dddddd;
}
    </style>

    <!-- Main styles -->

    <style type="text/css">
      /**
   * Generic
   */

      .main {
        font-family: Helvetica, Arial, sans-serif;
        letter-spacing: 0;
      }

      .main .main-td {
        padding: 40px 60px;
        border: 1px solid #dddddd;
        box-shadow: 0 1px 3px 0 rgba(0, 0, 0, 0.05);
        border-radius: 2px;
      }

      table {
        border-spacing: 0;
        border-collapse: separate;
        table-layout: fixed;
      }

      td {
        font-size: 16px;
        padding: 0;
        font-family: Helvetica, Arial, sans-serif;
      }

      a {
        border: none;
        outline: none !important;
      }

      /**
   * Header
   */

      .header td img {
        padding: 15px 0 30px;
        text-align: left;
      }

      .header .logo {
        text-align: left;
      }

      /**
   * Content
   */

      .content-td {
        font-size: 15px;
        line-height: 22px;
        padding: 0;
        color: #525252;
      }

      .content-td > :first-child {
        margin-top: 0;
      }

      .content-td h1 {
        font-size: 26px;
        line-height: 33px;
        color: #282f33;
        margin-bottom: 7px;
        margin-top: 30px;
        font-weight: normal;
      }

      .content-td h2 {
        font-size: 18px;
        font-weight: bold;
        color: #282f33;
        margin-top: 30px;
        margin-bottom: 7px;
      }

      .content-td h1 + h2 {
        margin-top: 0px !important;
      }

      .content-td h2 + h1 {
        margin-top: 0px !important;
      }

      .content-td h3,
      .content-td h4,
      .content-td h5 {
        font-size: 16px;
        font-weight: bold;
        margin-bottom: 5px;
      }

      .content-td p {
        margin: 0 0 17px 0;
        line-height: 1.5;
      }

      .content-td p img,
      .content-td h1 img,
      .content-td h2 img,
      .content-td li img,
      .content-td .intercom-h2b-button img {
        margin: 0;
        padding: 0;
      }

      .content-td p.intro {
        font-size: 20px;
        line-height: 30px;
      }

      .content-td blockquote {
        margin: 40px 0;
        font-style: italic;
        color: #8c8c8c;
        font-size: 18px;
        text-align: center;
        padding: 0 30px;
        font-family: Georgia, sans-serif;
        quotes: none;
      }

      .content-td blockquote a {
        color: #8c8c8c;
      }

      .content-td ul {
        list-style: disc;
        margin: 0 0 20px 40px;
        padding: 0;
      }

      .content-td ol {
        list-style: decimal;
        margin: 0 0 20px 40px;
        padding: 0;
      }

      .content-td img {
        max-width: 100%;
        margin: 0;
      }

      .content-td .intercom-container {
        margin-bottom: 16px;
      }

      .content-td div.intercom-container {
        margin-bottom: 17px;
        margin-top: 17px;
        line-height: 0;
      }

      .content-td hr {
        border: none;
        border-top: 1px solid #ddd;
        margin: 50px 30% 50px 30%;
      }

      .content-td table {
        border-collapse: collapse;
        border-spacing: 0;
        margin-bottom: 20px;
      }

      .content-td td,
      .content-td th {
        padding: 5px 7px;
        border: 1px solid #dadada;
        text-align: left;
        vertical-align: top;
      }

      .content-td th {
        font-weight: bold;
        background: #f6f6f6;
      }

      .content-td a {
        color: #1251ba;
      }

      .content td.content-td table.intercom-container {
        margin: 17px 0;
      }
      .content td.content-td table.intercom-container.intercom-align-center {
        margin-left: auto;
        margin-right: auto;
      }

      .content td.content-td table.intercom-container td {
        background-color: #4eb557;
        padding: 12px 35px;
        border-radius: 3px;
        font-family: Helvetica, Arial, sans-serif;
        margin: 0;
        border: none;
      }

      .content td.content-td table.intercom-container .intercom-h2b-button {
        display: inline-block;
        color: white;
        font-weight: bold;
        font-size: 14px;
        text-decoration: none;
        background-color: #4eb557;
        border: none !important;
        border-radius: 3px;
      }

      /**/
      .content-td pre {
        margin: 0 0 10px;
        padding: 10px;
        background-color: #f5f5f5;
        overflow: auto;
      }

      .content-td pre code {
        font-family: Courier, monospace;
        font-size: 14px;
        line-height: 1.4;
        white-space: nowrap;
      }

      .footer-td {
        text-align: center;
        padding: 21px 30px 15px;
      }

      .footer-td p,
      .footer-td a {
        font-size: 12px;
        color: #b7b7b7;
        text-decoration: none;
        font-weight: 300;
      }

      .footer-td p {
        margin: 0 0 6px 0;
      }

      .footer-td p.address {
        margin-top: 9px;
        line-height: 1.5em;
      }

      .footer-td p.powered-by {
        margin-top: 18px;
      }

      .footer-td p.unsub {
        margin: 0;
      }

      .footer .unsub a {
        text-decoration: underline;
        display: block;
        margin: 12px 0 0;
      }

      p.unsub a {
        text-decoration: underline;
      }

      .footer-td p.powered-by a {
        font-weight: bold;
      }

      .footer-td textarea {
        text-decoration: none;
        font-size: 12px;
        color: #b7b7b7;
        font-family: Helvetica, Arial, sans-serif;
        padding: 9px 0;
        font-weight: 300;
        line-height: normal;
      }

      a.intercom-h2b-button {
        background-color: #4eb557;
        font-size: 14px;
        color: #fff;
        font-weight: bold;
        border-radius: 3px;
        display: inline-block;
        text-decoration: none;
      }

      table.intercom-container td > a.intercom-h2b-button {
        padding: 0px;
      }
    </style>

    <!-- Responsive-->
    <style type="text/css" data-premailer="ignore">
      @media screen and (max-width: 595px) {
        body {
          padding: 10px !important;
        }
        .main {
          width: 100% !important;
        }
        .main .main-td {
          padding: 20px !important;
        }
        .header td {
          text-align: center;
        }
      }

      .content-td blockquote + * {
        margin-top: 20px !important;
      }

      .ExternalClass .content-td h1 {
        padding: 20px 0 !important;
      }

      .ExternalClass .content-td h2 {
        padding: 0 0 5px !important;
      }

      .ExternalClass .content-td p {
        padding: 10px 0 !important;
      }

      .ExternalClass .content-td .intercom-container {
        padding: 5px 0 !important;
      }

      .ExternalClass .content-td hr + * {
        padding-top: 30px !important;
      }

      .ExternalClass .content-td ol,
      .ExternalClass .content-td ul {
        padding: 0 0 20px 40px !important;
        margin: 0 !important;
      }

      .ExternalClass .content-td ol li,
      .ExternalClass .content-td ul li {
        padding: 3px 0 !important;
        margin: 0 !important;
      }

      .ExternalClass table .footer-td p {
        padding: 0 0 6px 0 !important;
        margin: 0 !important;
      }

      .ExternalClass table .footer-td p.powered-by,
      .ExternalClass table .footer-td p.unsub {
        padding-top: 15px;
      }
    </style>

    <style type="text/css">
      .intercom-align-right {
        text-align: right !important;
      }
      .intercom-align-center {
        text-align: center !important;
      }
      .intercom-align-left {
        text-align: left !important;
      }
      /* Over-ride for RTL */
      .right-to-left .intercom-align-right {
        text-align: left !important;
      }
      .right-to-left .intercom-align-left {
        text-align: right !important;
      }
      .right-to-left .intercom-align-left {
        text-align: right !important;
      }
      .right-to-left li {
        text-align: right !important;
        direction: rtl;
      }
      .right-to-left .intercom-align-left img,
      .right-to-left .intercom-align-left .intercom-h2b-button {
        margin-left: 0 !important;
      }
      .intercom-attachment,
      .intercom-attachments,
      .intercom-attachments td,
      .intercom-attachments th,
      .intercom-attachments tr,
      .intercom-attachments tbody,
      .intercom-attachments .icon,
      .intercom-attachments .icon img {
        border: none !important;
        box-shadow: none !important;
        padding: 0 !important;
        margin: 0 !important;
      }
      .intercom-attachments {
        margin: 10px 0 !important;
      }
      .intercom-attachments .icon,
      .intercom-attachments .icon img {
        width: 16px !important;
        height: 16px !important;
      }
      .intercom-attachments .icon {
        padding-right: 5px !important;
      }
      .intercom-attachment {
        display: inline-block !important;
        margin-bottom: 5px !important;
      }

      .intercom-interblocks-content-card {
        width: 334px !important;
        max-height: 136px !important;
        max-width: 100% !important;
        overflow: hidden !important;
        border-radius: 20px !important;
        font-size: 16px !important;
        border: 1px solid #e0e0e0 !important;
      }

      .intercom-interblocks-link,
      .intercom-interblocks-article-card {
        text-decoration: none !important;
      }

      .intercom-interblocks-article-text {
        width: 77.5% !important;
        float: right !important;
        background-color: #fff !important;
      }

      .intercom-interblocks-link-title,
      .intercom-interblocks-article-title {
        color: #519dd4 !important;
        font-size: 15px !important;
        margin: 16px 18px 12px !important;
        line-height: 1.3em !important;
        overflow: hidden !important;
      }

      .intercom-interblocks-link-description,
      .intercom-interblocks-article-body {
        margin: 0 18px 12px !important;
        font-size: 14px !important;
        color: #65757c !important;
        line-height: 1.3em !important;
      }

      .intercom-interblocks-link-author,
      .intercom-interblocks-article-author {
        margin: 10px 15px !important;
        height: 24px !important;
        line-height: normal !important;
      }

      .intercom-interblocks-link-author-avatar,
      .intercom-interblocks-article-author-avatar {
        width: 16px !important;
        height: 16px !important;
        display: inline-block !important;
        vertical-align: middle !important;
        float: left;
        margin-right: 5px;
      }

      .intercom-interblocks-link-author-avatar-image,
      .intercom-interblocks-article-author-avatar-image {
        width: 16px !important;
        height: 16px !important;
        border-radius: 50% !important;
        margin: 0 !important;
        vertical-align: top !important;
        font-size: 12px !important;
      }

      .intercom-interblocks-link-author-name,
      .intercom-interblocks-article-author-name {
        color: #74848b !important;
        margin: 0 0 0 5px !important;
        font-size: 12px !important;
        font-weight: 500 !important;
        overflow: hidden !important;
      }

      .intercom-interblocks-article-written-by {
        color: #8897a4 !important;
        margin: 1px 0 0 5px !important;
        font-size: 12px !important;
        overflow: hidden !important;
        vertical-align: middle !important;
        float: left !important;
      }
    </style>
    <title>Early Bird Access Tier Assignment</title>
  </head>

  <body style="background-color: #f9f9f9; margin: 0px; padding: 20px">
    <table
      cellspacing="0"
      border="0"
      cellpadding="0"
      align="center"
      width="595"
      bgcolor="white"
      class="main"
      style="
        border-collapse: separate;
        border-spacing: 0;
        font-family: Helvetica, Arial, sans-serif;
        letter-spacing: 0;
        table-layout: fixed;
      "
    >
      <tbody>
        <tr>
          <td
            class="main-td"
            style="
              border: 1px solid #dddddd;
              border-radius: 2px;
              box-shadow: 0 1px 3px 0 rgba(0, 0, 0, 0.05);
              font-family: Helvetica, Arial, sans-serif;
              font-size: 16px;
              padding: 40px 60px;
            "
          >
            <!-- Header -->

            <table
              width="100%"
              class="header"
              style="
                border-collapse: separate;
                border-spacing: 0;
                table-layout: fixed;
              "
            >
              <tbody>
                <tr>
                  <td
                    class="logo"
                    style="
                      font-family: Helvetica, Arial, sans-serif;
                      font-size: 16px;
                      padding: 0;
                      text-align: left;
                    "
                    align="left"
                  >
                    <img
                      src="https://res.cloudinary.com/dbxskvrgs/image/upload/v1695622925/Success.ai/Screenshot_2023-09-25_115143_brsubd.png"
                      class="featured"
                      style="padding: 15px 0 30px; text-align: left"
                    />
                  </td>
                </tr>
              </tbody>
            </table>

            <!-- Main content -->
            <table
              width="100%"
              class="content"
              style="
                border-collapse: separate;
                border-spacing: 0;
                table-layout: fixed;
              "
            >
              <tbody>
                <tr>
                  <td
                    class="content-td"
                    style="
                      color: #525252;
                      font-family: Helvetica, Arial, sans-serif;
                      font-size: 15px;
                      line-height: 22px;
                      padding: 0;
                    "
                  >
                    <p
                      class="intercom-align-left"
                      style="
                        line-height: 1.5;
                        margin: 0 0 17px;
                        text-align: left !important;
                      "
                      align="left"
                    >
                      Hi ${name}
                    </p>
                    <p
                      class="intercom-align-left"
                      style="
                        line-height: 1.5;
                        margin: 0 0 17px;
                        text-align: left !important;
                      "
                      align="left"
                    >
                    We're pleased to inform you that a plan has been successfully activated for your account associated with the email address ${email}.
                    If you have any questions or would like to make changes to your plan, please contact our administration team.
                    We're here to assist you with any adjustments you may need.

                    </p>
                   <h2>Activated Plan</h2>
                <table>
                  <tr>
                    <th>Plan Type</th>
                    <th>Credits</th>
                  </tr>
                  <tr>
                    <td>Active Leads</td>
                    <td>${activeLeads ? activeLeads : 0}</td>
                    
                  </tr>
                  <tr>
                    <td>Monthly Emails</td>
                    <td>${monthlyEmails ? monthlyEmails : 0}</td>
                    
                  </tr>
                  <tr>
                    <td>Ai-Writer Credits</td>
                    <td>${aiWriterCredits ? aiWriterCredits : 0}</td>
                    
                  </tr>
                  <tr>
                    <td>Leads Credits</td>
                    <td>${leadsCredits ? leadsCredits : 0}</td>
                   
                  </tr>
                </table>
                    <p
                      class="intercom-align-left"
                      style="
                        line-height: 1.5;
                        margin: 0 0 17px;
                        text-align: left !important;
                      "
                      align="left"
                    >
                      If you did not registered to Success.ai, please ignore
                      this e-mail.
                    </p>
                    <p
                      class="intercom-align-left"
                      style="
                        line-height: 1.5;
                        margin: 0 0 17px;
                        text-align: left !important;
                      "
                      align="left"
                    >
                      Success.ai Support<br /><a
                        href="mailto:support@success.ai"
                        target="_blank"
                        style="
                          border: none;
                          color: #1251ba;
                          outline: none !important;
                        "
                        >support@success.ai</a
                      >
                    </p>
                  </td>
                </tr>
              </tbody>
            </table>
          </td>
        </tr>
      </tbody>
    </table>
  </body>
</html>
   `;

  await sendEmail(email, "Account Already Exists", template);
}
export async function appsumoUserSendEmail(email, name) {
  const template = `
    <!DOCTYPE html>
    <html>
  <head>
    <meta content="text/html; charset=utf-8" http-equiv="Content-Type" />
    <meta name="viewport" content="width=device-width" />
    <meta name="format-detection" content="telephone=no" />
    <style type="text/css" data-premailer="ignore">
      #outlook a {
        padding: 0;
      }
      body {
        -webkit-text-size-adjust: none;
        -ms-text-size-adjust: none;
        font-weight: 400;
        margin: 0;
        padding: 0;
      }
      .ReadMsgBody {
        width: 100%;
      }
      .ExternalClass {
        width: 100%;
      }
      img {
        border: 0;
        max-width: 100%;
        height: auto;
        outline: none;
        display: inline-block;
        margin: 0;
        padding: 0;
        text-decoration: none;
        line-height: 100%;
      }
      #backgroundTable {
        height: 100% !important;
        margin: 0;
        padding: 0;
        width: 100% !important;
      }
    </style>

    <!-- Main styles -->

    <style type="text/css">
      /**
   * Generic
   */

      .main {
        font-family: Helvetica, Arial, sans-serif;
        letter-spacing: 0;
      }

      .main .main-td {
        padding: 40px 60px;
        border: 1px solid #dddddd;
        box-shadow: 0 1px 3px 0 rgba(0, 0, 0, 0.05);
        border-radius: 2px;
      }

      table {
        border-spacing: 0;
        border-collapse: separate;
        table-layout: fixed;
      }

      td {
        font-size: 16px;
        padding: 0;
        font-family: Helvetica, Arial, sans-serif;
      }

      a {
        border: none;
        outline: none !important;
      }

      /**
   * Header
   */

      .header td img {
        padding: 15px 0 30px;
        text-align: left;
      }

      .header .logo {
        text-align: left;
      }

      /**
   * Content
   */

      .content-td {
        font-size: 15px;
        line-height: 22px;
        padding: 0;
        color: #525252;
      }

      .content-td > :first-child {
        margin-top: 0;
      }

      .content-td h1 {
        font-size: 26px;
        line-height: 33px;
        color: #282f33;
        margin-bottom: 7px;
        margin-top: 30px;
        font-weight: normal;
      }

      .content-td h2 {
        font-size: 18px;
        font-weight: bold;
        color: #282f33;
        margin-top: 30px;
        margin-bottom: 7px;
      }

      .content-td h1 + h2 {
        margin-top: 0px !important;
      }

      .content-td h2 + h1 {
        margin-top: 0px !important;
      }

      .content-td h3,
      .content-td h4,
      .content-td h5 {
        font-size: 16px;
        font-weight: bold;
        margin-bottom: 5px;
      }

      .content-td p {
        margin: 0 0 17px 0;
        line-height: 1.5;
      }

      .content-td p img,
      .content-td h1 img,
      .content-td h2 img,
      .content-td li img,
      .content-td .intercom-h2b-button img {
        margin: 0;
        padding: 0;
      }

      .content-td p.intro {
        font-size: 20px;
        line-height: 30px;
      }

      .content-td blockquote {
        margin: 40px 0;
        font-style: italic;
        color: #8c8c8c;
        font-size: 18px;
        text-align: center;
        padding: 0 30px;
        font-family: Georgia, sans-serif;
        quotes: none;
      }

      .content-td blockquote a {
        color: #8c8c8c;
      }

      .content-td ul {
        list-style: disc;
        margin: 0 0 20px 40px;
        padding: 0;
      }

      .content-td ol {
        list-style: decimal;
        margin: 0 0 20px 40px;
        padding: 0;
      }

      .content-td img {
        max-width: 100%;
        margin: 0;
      }

      .content-td .intercom-container {
        margin-bottom: 16px;
      }

      .content-td div.intercom-container {
        margin-bottom: 17px;
        margin-top: 17px;
        line-height: 0;
      }

      .content-td hr {
        border: none;
        border-top: 1px solid #ddd;
        margin: 50px 30% 50px 30%;
      }

      .content-td table {
        border-collapse: collapse;
        border-spacing: 0;
        margin-bottom: 20px;
      }

      .content-td td,
      .content-td th {
        padding: 5px 7px;
        border: 1px solid #dadada;
        text-align: left;
        vertical-align: top;
      }

      .content-td th {
        font-weight: bold;
        background: #f6f6f6;
      }

      .content-td a {
        color: #1251ba;
      }

      .content td.content-td table.intercom-container {
        margin: 17px 0;
      }
      .content td.content-td table.intercom-container.intercom-align-center {
        margin-left: auto;
        margin-right: auto;
      }

      .content td.content-td table.intercom-container td {
        background-color: #4eb557;
        padding: 12px 35px;
        border-radius: 3px;
        font-family: Helvetica, Arial, sans-serif;
        margin: 0;
        border: none;
      }

      .content td.content-td table.intercom-container .intercom-h2b-button {
        display: inline-block;
        color: white;
        font-weight: bold;
        font-size: 14px;
        text-decoration: none;
        background-color: #4eb557;
        border: none !important;
        border-radius: 3px;
      }

      /**/
      .content-td pre {
        margin: 0 0 10px;
        padding: 10px;
        background-color: #f5f5f5;
        overflow: auto;
      }

      .content-td pre code {
        font-family: Courier, monospace;
        font-size: 14px;
        line-height: 1.4;
        white-space: nowrap;
      }

      .footer-td {
        text-align: center;
        padding: 21px 30px 15px;
      }

      .footer-td p,
      .footer-td a {
        font-size: 12px;
        color: #b7b7b7;
        text-decoration: none;
        font-weight: 300;
      }

      .footer-td p {
        margin: 0 0 6px 0;
      }

      .footer-td p.address {
        margin-top: 9px;
        line-height: 1.5em;
      }

      .footer-td p.powered-by {
        margin-top: 18px;
      }

      .footer-td p.unsub {
        margin: 0;
      }

      .footer .unsub a {
        text-decoration: underline;
        display: block;
        margin: 12px 0 0;
      }

      p.unsub a {
        text-decoration: underline;
      }

      .footer-td p.powered-by a {
        font-weight: bold;
      }

      .footer-td textarea {
        text-decoration: none;
        font-size: 12px;
        color: #b7b7b7;
        font-family: Helvetica, Arial, sans-serif;
        padding: 9px 0;
        font-weight: 300;
        line-height: normal;
      }

      a.intercom-h2b-button {
        background-color: #4eb557;
        font-size: 14px;
        color: #fff;
        font-weight: bold;
        border-radius: 3px;
        display: inline-block;
        text-decoration: none;
      }

      table.intercom-container td > a.intercom-h2b-button {
        padding: 0px;
      }
    </style>

    <!-- Responsive-->
    <style type="text/css" data-premailer="ignore">
      @media screen and (max-width: 595px) {
        body {
          padding: 10px !important;
        }
        .main {
          width: 100% !important;
        }
        .main .main-td {
          padding: 20px !important;
        }
        .header td {
          text-align: center;
        }
      }

      .content-td blockquote + * {
        margin-top: 20px !important;
      }

      .ExternalClass .content-td h1 {
        padding: 20px 0 !important;
      }

      .ExternalClass .content-td h2 {
        padding: 0 0 5px !important;
      }

      .ExternalClass .content-td p {
        padding: 10px 0 !important;
      }

      .ExternalClass .content-td .intercom-container {
        padding: 5px 0 !important;
      }

      .ExternalClass .content-td hr + * {
        padding-top: 30px !important;
      }

      .ExternalClass .content-td ol,
      .ExternalClass .content-td ul {
        padding: 0 0 20px 40px !important;
        margin: 0 !important;
      }

      .ExternalClass .content-td ol li,
      .ExternalClass .content-td ul li {
        padding: 3px 0 !important;
        margin: 0 !important;
      }

      .ExternalClass table .footer-td p {
        padding: 0 0 6px 0 !important;
        margin: 0 !important;
      }

      .ExternalClass table .footer-td p.powered-by,
      .ExternalClass table .footer-td p.unsub {
        padding-top: 15px;
      }
    </style>

    <style type="text/css">
      .intercom-align-right {
        text-align: right !important;
      }
      .intercom-align-center {
        text-align: center !important;
      }
      .intercom-align-left {
        text-align: left !important;
      }
      /* Over-ride for RTL */
      .right-to-left .intercom-align-right {
        text-align: left !important;
      }
      .right-to-left .intercom-align-left {
        text-align: right !important;
      }
      .right-to-left .intercom-align-left {
        text-align: right !important;
      }
      .right-to-left li {
        text-align: right !important;
        direction: rtl;
      }
      .right-to-left .intercom-align-left img,
      .right-to-left .intercom-align-left .intercom-h2b-button {
        margin-left: 0 !important;
      }
      .intercom-attachment,
      .intercom-attachments,
      .intercom-attachments td,
      .intercom-attachments th,
      .intercom-attachments tr,
      .intercom-attachments tbody,
      .intercom-attachments .icon,
      .intercom-attachments .icon img {
        border: none !important;
        box-shadow: none !important;
        padding: 0 !important;
        margin: 0 !important;
      }
      .intercom-attachments {
        margin: 10px 0 !important;
      }
      .intercom-attachments .icon,
      .intercom-attachments .icon img {
        width: 16px !important;
        height: 16px !important;
      }
      .intercom-attachments .icon {
        padding-right: 5px !important;
      }
      .intercom-attachment {
        display: inline-block !important;
        margin-bottom: 5px !important;
      }

      .intercom-interblocks-content-card {
        width: 334px !important;
        max-height: 136px !important;
        max-width: 100% !important;
        overflow: hidden !important;
        border-radius: 20px !important;
        font-size: 16px !important;
        border: 1px solid #e0e0e0 !important;
      }

      .intercom-interblocks-link,
      .intercom-interblocks-article-card {
        text-decoration: none !important;
      }

      .intercom-interblocks-article-text {
        width: 77.5% !important;
        float: right !important;
        background-color: #fff !important;
      }

      .intercom-interblocks-link-title,
      .intercom-interblocks-article-title {
        color: #519dd4 !important;
        font-size: 15px !important;
        margin: 16px 18px 12px !important;
        line-height: 1.3em !important;
        overflow: hidden !important;
      }

      .intercom-interblocks-link-description,
      .intercom-interblocks-article-body {
        margin: 0 18px 12px !important;
        font-size: 14px !important;
        color: #65757c !important;
        line-height: 1.3em !important;
      }

      .intercom-interblocks-link-author,
      .intercom-interblocks-article-author {
        margin: 10px 15px !important;
        height: 24px !important;
        line-height: normal !important;
      }

      .intercom-interblocks-link-author-avatar,
      .intercom-interblocks-article-author-avatar {
        width: 16px !important;
        height: 16px !important;
        display: inline-block !important;
        vertical-align: middle !important;
        float: left;
        margin-right: 5px;
      }

      .intercom-interblocks-link-author-avatar-image,
      .intercom-interblocks-article-author-avatar-image {
        width: 16px !important;
        height: 16px !important;
        border-radius: 50% !important;
        margin: 0 !important;
        vertical-align: top !important;
        font-size: 12px !important;
      }

      .intercom-interblocks-link-author-name,
      .intercom-interblocks-article-author-name {
        color: #74848b !important;
        margin: 0 0 0 5px !important;
        font-size: 12px !important;
        font-weight: 500 !important;
        overflow: hidden !important;
      }

      .intercom-interblocks-article-written-by {
        color: #8897a4 !important;
        margin: 1px 0 0 5px !important;
        font-size: 12px !important;
        overflow: hidden !important;
        vertical-align: middle !important;
        float: left !important;
      }
    </style>
  </head>

  <body style="background-color: #f9f9f9; margin: 0px; padding: 20px">
    <table
      cellspacing="0"
      border="0"
      cellpadding="0"
      align="center"
      width="595"
      bgcolor="white"
      class="main"
      style="
        border-collapse: separate;
        border-spacing: 0;
        font-family: Helvetica, Arial, sans-serif;
        letter-spacing: 0;
        table-layout: fixed;
      "
    >
      <tbody>
        <tr>
          <td
            class="main-td"
            style="
              border: 1px solid #dddddd;
              border-radius: 2px;
              box-shadow: 0 1px 3px 0 rgba(0, 0, 0, 0.05);
              font-family: Helvetica, Arial, sans-serif;
              font-size: 16px;
              padding: 40px 60px;
            "
          >
            <!-- Header -->

            <table
              width="100%"
              class="header"
              style="
                border-collapse: separate;
                border-spacing: 0;
                table-layout: fixed;
              "
            >
              <tbody>
                <tr>
                  <td
                    class="logo"
                    style="
                      font-family: Helvetica, Arial, sans-serif;
                      font-size: 16px;
                      padding: 0;
                      text-align: left;
                    "
                    align="left"
                  >
                    <img
                      src="https://res.cloudinary.com/dbxskvrgs/image/upload/v1695622925/Success.ai/Screenshot_2023-09-25_115143_brsubd.png"
                      class="featured"
                      style="padding: 15px 0 30px; text-align: left"
                    />
                  </td>
                </tr>
              </tbody>
            </table>

            <!-- Main content -->
            <table
              width="100%"
              class="content"
              style="
                border-collapse: separate;
                border-spacing: 0;
                table-layout: fixed;
              "
            >
              <tbody>
                <tr>
                  <td
                    class="content-td"
                    style="
                      color: #525252;
                      font-family: Helvetica, Arial, sans-serif;
                      font-size: 15px;
                      line-height: 22px;
                      padding: 0;
                    "
                  >
                    <p
                      class="intercom-align-left"
                      style="
                        line-height: 1.5;
                        margin: 0 0 17px;
                        text-align: left !important;
                      "
                      align="left"
                    >
                      Hi ${name}
                    </p>
                    <p
                      class="intercom-align-left"
                      style="
                        line-height: 1.5;
                        margin: 0 0 17px;
                        text-align: left !important;
                      "
                      align="left"
                    >
                    We're reaching out to inform you that it seems you've already been assigned an AppSumo plan for our product. This means that you currently have an active subscription through AppSumo, and therefore you won't be able to purchase another plan directly through our website.
                    We understand that this might cause confusion or inconvenience, but rest assured, we're here to assist you. If you have any questions or if you require further assistance regarding your subscription or any related matter, please don't hesitate to reach out to our support team.
                    Our dedicated support team is available to address any concerns you may have and to provide personalized assistance tailored to your needs. 

                    <p>
                    We understand that this might cause confusion or inconvenience, but rest assured, we're here to assist you. If you have any questions or if you require further assistance regarding your subscription or any related matter, please don't hesitate to reach out to our support team.
                    </p>
                    <p>
                    Thank you for your understanding and cooperation. We appreciate your continued support and look forward to assisting you further.
                    </p>

                    </p>
                    <p
                      class="intercom-align-left"
                      style="
                        line-height: 1.5;
                        margin: 0 0 17px;
                        text-align: left !important;
                      "
                      align="left"
                    >
                      If you did not registered to Success.ai, please ignore
                      this e-mail.
                    </p>
                    <p
                      class="intercom-align-left"
                      style="
                        line-height: 1.5;
                        margin: 0 0 17px;
                        text-align: left !important;
                      "
                      align="left"
                    >
                      Success.ai Support<br /><a
                        href="mailto:support@success.ai"
                        target="_blank"
                        style="
                          border: none;
                          color: #1251ba;
                          outline: none !important;
                        "
                        >support@success.ai</a
                      >
                    </p>
                  </td>
                </tr>
              </tbody>
            </table>
          </td>
        </tr>
      </tbody>
    </table>
  </body>
</html>

    `;

  await sendEmail(email, "Already Subscribed To AppSumo Plan ", template);
}
async function sendEmail(email, subject, template) {
  try {
    const resend = new Resend(process.env.RESEND_API_KEY);
    const data = await resend.emails.send({
      from: process.env.RESEND_FROM,
      to: [email],
      subject: subject,
      html: template,
    });
  } catch (error) {
    // console.log("Error sending email:", error);
    rollbar.error("Error sending email:", error);
    throw error;
  }
}
