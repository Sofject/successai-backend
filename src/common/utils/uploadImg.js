import { v4 as uuidv4 } from "uuid";
import AWS from "aws-sdk";
import LeadSaved from "../../leads/models/leads.saved.model.js";
import { Parser } from "json2csv";

AWS.config.update({
  accessKeyId: process.env.AWS_ACCESS_KEY,
  secretAccessKey: process.env.AWS_SECRET_KEY,
  region: process.env.AWS_REGION,
  signatureVersion: "v4",
});

const s3 = new AWS.S3();
function normalizeS3Url(url) {
  if (!url || typeof url !== 'string') {
    return url;
  }
  
  try {
    let normalized = url.trim();
    
    // First, try to decode the URL to handle any encoding issues
    try {
      normalized = decodeURIComponent(normalized);
    } catch (e) {
      // If decoding fails, continue with the original URL
    }
    
    // Remove any URL-encoded spaces (%20) that shouldn't be there
    normalized = normalized.replace(/%20/g, '');
    
    // Remove any actual spaces in the URL
    normalized = normalized.replace(/\s+/g, '');
    
    // Fix double slashes (but preserve https:// or http://)
    // Replace // with / but keep :// intact
    normalized = normalized.replace(/([^:]\/)\/+/g, '$1');
    
    // Extract the actual S3 URL from the string
    // Handle cases where URL might be prefixed like: https://staging.success.ai/campaigns/...s3...amazonaws.com/...
    // First, try to find a complete S3 URL pattern
    const s3UrlMatch = normalized.match(/(https?:\/\/[^\/\s]*\.s3\.[^\/\s]*\.amazonaws\.com\/[^\s"']*)/i);
    if (s3UrlMatch) {
      normalized = s3UrlMatch[1];
    } else {
      // If no complete match, find the S3 bucket pattern and reconstruct
      // Look for pattern: bucketname.s3.region.amazonaws.com/path
      const s3BucketPattern = /([^\/\s]+)\.s3\.([^\/\s]+)\.amazonaws\.com\/([^\s"']*)/i;
      const bucketMatch = normalized.match(s3BucketPattern);
      if (bucketMatch) {
        // Reconstruct the proper S3 URL
        normalized = `https://${bucketMatch[1]}.s3.${bucketMatch[2]}.amazonaws.com/${bucketMatch[3]}`;
      }
    }
    
    // Ensure proper URL encoding for special characters in the path
    try {
      const urlObj = new URL(normalized);
      // Reconstruct the URL with proper encoding
      normalized = urlObj.toString();
    } catch (e) {
      // If URL parsing fails, try to fix common issues
      // Remove any remaining spaces or invalid characters
      normalized = normalized.replace(/\s+/g, '').replace(/([^:]\/)\/+/g, '$1');
    }
    
    return normalized;
  } catch (error) {
    console.error('Error normalizing URL:', error);
    return url;
  }
}

function generatePresignedUrl(filename) {
  return new Promise((resolve, reject) => {
    const fileId = uuidv4();
    const signedUrlExpireSeconds = 60 * 15; // 15 minutes
    const _filename = filename || `${fileId}.jpg`;

    const key = `users/${fileId}/${_filename}`;

    const params = {
      Key: key,
      Bucket: process.env.AWS_BUCKET_NAME,
      ACL: "public-read",
      Expires: signedUrlExpireSeconds,
    };

    s3.getSignedUrl("putObject", params, (err, signedUrl) => {
      if (err) {
        reject(err);
      } else {
        resolve({
          signedUrl: signedUrl,
          url: `https://${process.env.AWS_BUCKET_NAME}.s3.${process.env.AWS_REGION}.amazonaws.com/${key}`,
        });
      }
    });
  });
}

const uploadImg = async (req) => {
  if(process.env.UPLOAD_TO_AWS_S3){
    const signedUrl = await generatePresignedUrl(req.params.fileName);

    return {
      putUrl: signedUrl.signedUrl,
      getUrl: signedUrl.url,
    };
  }else{
    return {
      putUrl: "",
      getUrl:"",
    };
  }
 
};



export async function uploadImage(matches, body) {
  const bucketName = process.env.AWS_BUCKET_NAME;
  try {
    for (const match of matches) {
      try {
      const fileName = `uploads/${Date.now()}-${Math.floor(Math.random() * 1000)}.png`;
      const base64Image = match[1];

      const buffer = Buffer.from(base64Image, 'base64');

      const params = {
        Bucket: bucketName,
        Key: fileName,
        Body: buffer,
        ContentEncoding: 'base64',
        ContentType: 'image/png'
      };

        const uploadResult = await s3.upload(params).promise();
        // Normalize the S3 URL to ensure proper format (no spaces, proper encoding)
        const normalizedUrl = normalizeS3Url(uploadResult.Location);
        body = body.replace(match[0], normalizedUrl);
      } catch (imageError) {
        console.error('Error uploading individual image to S3:', imageError.message);
        // Continue with next image, keep base64 for this one
      }
    }
    return body;

  } catch (error) {
    console.error('Error uploading image:', error);
    throw error;
  }
}

export async function uploadFileToS3 (file) {
  const bucketName = process.env.AWS_BUCKET_NAME;
  try {
    const fileName = `uploads/${Date.now()}-${Math.floor(Math.random() * 1000)}.png`;

    const params = {
      Bucket: bucketName,
      Key: fileName,
      Body: file.buffer,
      ContentType: file.mimetype,
    };

    const uploadResult = await s3.upload(params).promise();

    return uploadResult.key;
  } catch (error) {
    throw error;
  }

};

export async function deleteImagesFromS3(urls) {
  const bucketName = process.env.AWS_BUCKET_NAME;

  const keys = urls.map((url) => {
    const match = url.match(/uploads\/.+/);
    return match ? match[0] : null;
  }).filter(Boolean);

  if (keys.length === 0) {
    console.log('No valid keys found to delete.');
    return;
  }

  const deleteParams = {
    Bucket: bucketName,
    Delete: {
      Objects: keys.map((key) => ({ Key: key })),
    },
  };

  try {
    const result = await s3.deleteObjects(deleteParams).promise();
    if (result.Errors && result.Errors.length > 0) {
      console.error('Errors:', result.Errors);
    }
  } catch (error) {
    console.error('Error deleting objects from S3:', error);
  }
}



export async function duplicateImageAndReplaceUrl(matches, body) {
  const bucketName = process.env.AWS_BUCKET_NAME;
  const prefix = 'uploads/';

  for (const imgUrlMatch of matches) {
    try {
      const originalUrl = imgUrlMatch[1];
      const originalKey = originalUrl.split(`${bucketName}.s3.${process.env.AWS_REGION}.amazonaws.com/`)[1];
      if (!originalKey) {
        console.log('Failed to extract the S3 key from the URL.');
        return body;
      }

      const newKey = `${prefix}${Date.now()}-${Math.floor(Math.random() * 1000)}.png`;

      await s3
        .copyObject({
          Bucket: bucketName,
          CopySource: `/${bucketName}/${originalKey}`,
          Key: newKey,
        })
        .promise();

      const newUrl = `https://${bucketName}.s3.${process.env.AWS_REGION}.amazonaws.com/${newKey}`;
      // Normalize the URL to ensure proper format
      const normalizedUrl = normalizeS3Url(newUrl);

      body = body.replace(originalUrl, normalizedUrl);

    } catch (error) {
      console.error('Error duplicating image in S3:', error);
    }
  }
  return body;
}

async function generateAndUploadCsv(filename, data) {
  if (!Array.isArray(data) || data.length === 0) {
    console.warn(`Skipping CSV generation for ${filename} due to empty or invalid data.`);
    return null; // Avoids processing invalid data
  }

  // Ensure all elements in `data` are objects
  if (!data.every(item => typeof item === "object" && item !== null)) {
    console.error(`Invalid data format for ${filename}:`, data);
    return null;
  }

  try {
    const bucketName = process.env.AWS_CSV_BUCKET_NAME;
    const parser = new Parser();
    const csv = parser.parse(data);
    const key = `csv-exports/${filename}-${Date.now()}.csv`;
    await s3
      .upload({
        Bucket: bucketName,
        Key: key,
        Body: csv,
        ContentType: "text/csv",
        ContentDisposition: `attachment; filename="${filename}.csv"`,
      })
      .promise();

    // return `https://${bucketName}.s3.${process.env.AWS_REGION}.amazonaws.com/${key}`;
    return `${key}`;
  } catch (error) {
    console.error(`Error uploading CSV for ${filename}:`, error);
    throw error;
  }
}

export async function startUploadCSVFromLeadSaved(weeksAgo = 1, batchSize = 100) {
  const now = new Date();

  // Calculate start time (weeksAgo weeks before today)
  const startTime = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - (weeksAgo * 7), 0, 0, 0, 0));

  // Calculate end time (End of today)
  const endTime = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 23, 59, 59, 999));

  console.log(`Fetching records from ${startTime.toISOString()} to ${endTime.toISOString()}`);

  await uploadCSVFromLeadSaved(startTime, endTime, batchSize);
}

export async function uploadCSVFromLeadSaved(startTime, endTime, batchSize) {
  console.log(`Fetching all records between ${startTime} and ${endTime}...`);

  const allRecords = await LeadSaved.find(
    { 
      createdAt: { $gte: startTime, $lt: endTime }, 
      leadSavedUrl: { $in: [null, undefined] },
      data: { $exists: true, $not: { $size: 0 } }  // Ensures 'data' exists and is not empty
    },
    { data: 1, name: 1, createdAt: 1 }
  )
  .sort({ createdAt: 1 })
  .lean();

  console.log(`Total records fetched: ${allRecords.length}`);

  if (allRecords.length === 0) {
    console.log("No records to process.");
    return;
  }

  let processed = 0;

  for (let i = 0; i < allRecords.length; i += batchSize) {
    const batch = allRecords.slice(i, i + batchSize);

    console.log(`Processing batch ${Math.ceil(i / batchSize) + 1}/${Math.ceil(allRecords.length / batchSize)}...`);

    // Process all CSV uploads in parallel
    const uploadResults = await Promise.allSettled(
      batch.map(async (record) => {
        try {
          const leadSavedUrl = await generateAndUploadCsv(record?.name?.trim(), record?.data ?? []);
          return { recordId: record._id, leadSavedUrl, dataLength: record?.data?.length || 0 };
        } catch (error) {
          console.error(`Failed to process record ${record._id}:`, error);
          return null;
        }
      })
    );

    // Filter successful uploads
    const successfulUpdates = uploadResults
      .filter(result => result.status === "fulfilled" && result.value !== null)
      .map(result => ({
        updateOne: {
          filter: { _id: result.value.recordId },
          update: { 
            $set: { leadSavedUrl: result.value.leadSavedUrl, dataLength: result.value.dataLength },
            $unset: { data: 1 } 
          }
        }
      }));

    // Perform bulk update in MongoDB
    if (successfulUpdates.length > 0) {
      await LeadSaved.bulkWrite(successfulUpdates);
      console.log(`Batch update successful. Updated ${successfulUpdates.length} records.`);
    }

    processed += batch.length;
    console.log(`Batch processed. Total processed: ${processed}`);
  }

  console.log("All records processed successfully.");
}

export function cleanImageUrlsInBody(body) {
  if (!body || typeof body !== 'string') {
    return body;
  }
  
  try {
    // Match all img tags with src attributes
    const imgTagRegex = /<img([^>]*?)\s+src\s*=\s*["']?([^"'>\s]+)["']?([^>]*?)>/gi;
    let cleanedBody = body;
    let match;
    
    while ((match = imgTagRegex.exec(body)) !== null) {
      const [fullMatch, beforeSrc, srcUrl, afterSrc] = match;
      
      // Only process S3 URLs (amazonaws.com)
      if (srcUrl && srcUrl.includes('amazonaws.com')) {
        const normalizedUrl = normalizeS3Url(srcUrl);
        if (normalizedUrl !== srcUrl) {
          // Replace the malformed URL with the normalized one
          cleanedBody = cleanedBody.replace(fullMatch, `<img${beforeSrc}src="${normalizedUrl}"${afterSrc}>`);
        }
      }
    }
    
    return cleanedBody;
  } catch (error) {
    console.error('Error cleaning image URLs in body:', error);
    return body;
  }
}

export default uploadImg;
