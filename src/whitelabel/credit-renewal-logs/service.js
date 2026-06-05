import MonthlyCreditRenewalLogs from "./model.js";

export async function getCreditRenewalLogs (filters) {
    const {
        partnerEmail,
        partnerId,
        logType,
        level,
        userEmail,
        userId,
        cronRunId,
        message,
        dateFrom,
        monthFrom,
        yearFrom,
        dateTo,
        monthTo,
        yearTo,
        limit = 100,
        skip = 0
    } = filters;

    const filterQuery = {};

    // Use for...of loop to populate simple fields
    const simpleFields = {
        partnerEmail,
        partnerId,
        logType,
        level,
        userEmail,
        userId,
        cronRunId
    };

    for (const [key, value] of Object.entries(simpleFields)) {
        if (value) {
            filterQuery[key] = value;
        }
    }

    // Add message as case-insensitive regex
    if (message) {
        filterQuery.message = new RegExp(message, 'i');
    }

    // Add date range filter if valid
    const isValidDate = (d, m, y) => d && m && y;

    if (isValidDate(dateFrom, monthFrom, yearFrom) || isValidDate(dateTo, monthTo, yearTo)) {
        filterQuery.timestamp = {};

        if (isValidDate(dateFrom, monthFrom, yearFrom)) {
            filterQuery.timestamp.$gte = new Date(`${yearFrom}-${monthFrom.padStart(2, '0')}-${dateFrom.padStart(2, '0')}T00:00:00.000Z`);
        }

        if (isValidDate(dateTo, monthTo, yearTo)) {
            filterQuery.timestamp.$lte = new Date(`${yearTo}-${monthTo.padStart(2, '0')}-${dateTo.padStart(2, '0')}T23:59:59.999Z`);
        }
    }

    const parsedLimit = parseInt(limit);
    const parsedSkip = parseInt(skip);

    // Fetch both logs and count using Promise.allSettled
    const [logsResult, countResult] = await Promise.allSettled([
        MonthlyCreditRenewalLogs.find(filterQuery)
            .sort({ timestamp: -1 })
            .skip(parsedSkip)
            .limit(parsedLimit),
        MonthlyCreditRenewalLogs.countDocuments(filterQuery)
    ]);

    const logs = logsResult.status === 'fulfilled' ? logsResult.value : [];
    const totalCount = countResult.status === 'fulfilled' ? countResult.value : 0;

    return {
        totalCount,
        count: logs.length,
        data: logs
    };
}