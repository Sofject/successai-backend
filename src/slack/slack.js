import { Channel, Status, Subject } from './slack.constant.js';
import { config } from './slack.config.js';
import { WebClient } from '@slack/web-api';
import Slack from './models/slack.model.js';
import rollbar from '../common/utils/rollbar.js';

export async function postMessage(subject, data) {
    const channel = Channel[subject];

    if (!channel) {
        console.warn(`Invalid subject passed in postMessage function: ${subject}`);
        rollbar.error(`Invalid subject passed in postMessage function: ${subject}`);
        return;
    }

    try {
        // Pick correct token depending on subject
        let slackToken = config.SLACK_TOKEN;

        if ([Subject.DFY_DOMAIN_ORDER_CREATED, Subject.DFY_DOMAIN_ORDER_CANCELLED].includes(subject)) {
            slackToken = config.SLACK_BOT_TOKEN;
        }

        const web = new WebClient(slackToken);

        switch (subject) {
            case Subject.EMAIL_ENGINE_INSTANCE_STATS: {
                if (data.length) {
                    const result = await web.chat.postMessage({
                        channel,
                        attachments: [{
                            blocks: [
                                {
                                    "type": "rich_text",
                                      "elements": [
                                        {
                                          "type": "rich_text_section",
                                          "elements": [
                                            {
                                              "type": "text",
                                              "text": "Stats of Email Engine Instances"
                                            }
                                          ]
                                        }
                                      ]
                                },
                                {
                                    "type": "rich_text",
                                    "elements": [
                                        {
                                            "type": "rich_text_preformatted",
                                            "elements": [
                                                {
                                                    "type": "text",
                                                    "text": `${JSON.stringify(data, null, 2)}`
                                                }
                                            ],
                                            "border": 0
                                        }
                                    ]
                                }
                            ]
                        }]
                    });
                    await Slack.create({
                        channel,
                        subject,
                        status: Status.SUCCESS,
                        payload: result,
                    })
                } else {
                    const result = await web.chat.postMessage({
                        channel,
                        attachments: [{
                            blocks: [
                                {
                                    "type": "rich_text",
                                      "elements": [
                                        {
                                          "type": "rich_text_section",
                                          "elements": [
                                            {
                                              "type": "text",
                                              "text": "Email Engine Instances are not available"
                                            }
                                          ]
                                        }
                                      ]
                                }
                            ]
                        }]
                    });
                    await Slack.create({
                        channel,
                        subject,
                        status: Status.SUCCESS,
                        payload: result,
                    })
                }
                break;
            }
                
            case Subject.DFY_DOMAIN_ORDER_CREATED: {
                const result = await web.chat.postMessage({
                    channel,
                    text: "New DFY Order",
                    attachments: [
                    {
                        blocks: [
                        {
                            type: "rich_text",
                            elements: [
                            {
                                type: "rich_text_section",
                                elements: [
                                {
                                    type: "text",
                                    text: "New DFY Order Created",
                                    style: { bold: true }
                                }
                                ]
                            },
                            {
                                type: "rich_text_preformatted",
                                elements: [
                                {
                                    type: "text",
                                    text: `User: ${data.userEmail}\n\n${data.domainEmailsText || 'No domains'}`
                                }
                                ]
                            }
                            ]
                        }
                        ]
                    }
                    ]
                });

                await Slack.create({
                    channel,
                    subject,
                    status: Status.SUCCESS,
                    payload: result,
                });

                break;
            }

            case Subject.DFY_DOMAIN_ORDER_CANCELLED: {
                const result = await web.chat.postMessage({
                    channel,
                    text: "DFY Order Cancelled",
                    attachments: [
                    {
                        blocks: [
                        {
                            type: "rich_text",
                            elements: [
                            {
                                type: "rich_text_section",
                                elements: [
                                {
                                    type: "text",
                                    text: "DFY Order Cancelled",
                                    style: { bold: true }
                                }
                                ]
                            },
                            {
                                type: "rich_text_preformatted",
                                elements: [
                                {
                                    type: "text",
                                    text: `User: ${data.userEmail}\n\n${data.domainEmailsText || 'No domains'}`
                                }
                                ]
                            }
                            ]
                        }
                        ]
                    }
                    ]
                });

                await Slack.create({
                    channel,
                    subject,
                    status: Status.SUCCESS,
                    payload: result,
                });

                break;
            }
                
            default: {
                console.warn('Subject is incorrect for posting message in slack');
                break;
            }
        }
    } catch (error) {
        console.error('Error posting message in slack:', error);
        await Slack.create({
            channel,
            subject,
            status: Status.FAIL,
            payload: error,
        })
    }
}