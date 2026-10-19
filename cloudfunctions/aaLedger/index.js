const cloud = require('wx-server-sdk');
const { createHandler } = require('./service');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const handler = createHandler(cloud.database());
exports.main = (event) => handler(event, cloud.getWXContext());
