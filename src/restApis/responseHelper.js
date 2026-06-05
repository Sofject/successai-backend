export const CreateErrorResponse = (error) => {
    return {
        status: 'error',
        success: false,
        errors: {
            message: error,
        },
    };
};

export const CreateSuccessResponse = (message, data = {}) => {
    return {
        status: 'success',
        success: true,
        message: message,
        data: data,
    };
};