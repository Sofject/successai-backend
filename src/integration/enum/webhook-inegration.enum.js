const EventOptions = {
	Opened: 'email_opened',
	Sent: 'email_sent',
	Click: 'email_link_clicked',
	Bounce : 'email_bounced',
	Unsubscribe : "lead_unsubscribed",
	Reply: "reply_received",
	Completed: "campaign_completed",
	Error: "email_account_error",
	Interested: "lead_marked_interested",
	NotInterested: "lead_marked_not_interested",
	Neutral: "lead_marked_neutral",
	Booked: "meeting_booked",
	Closed: "closed",
	MeetingCompleteNotClosed: "meeting_complete_not_closed",
	OutOFOFFice: "out_of_office",
	WrongPerson: "wrong_person"

};

export default EventOptions;
