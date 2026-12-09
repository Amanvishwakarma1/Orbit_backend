const { DataTypes } = require('../../core/database/mongoOperators');
const sequelize = require('../../core/config/database');

const InvoiceDocument = sequelize.define('InvoiceDocument', {
  id: {
    type: DataTypes.STRING,
    primaryKey: true
  },
  document_id: {
    type: DataTypes.STRING,
    allowNull: false
  },
  filename: {
    type: DataTypes.STRING,
    allowNull: false
  },
  original_filename: {
    type: DataTypes.STRING,
    allowNull: true
  },
  file_url: {
    type: DataTypes.TEXT,
    allowNull: true
  },
  cloudinary_public_id: {
    type: DataTypes.STRING,
    allowNull: true
  },
  mimetype: {
    type: DataTypes.STRING,
    allowNull: true
  },
  status: {
    type: DataTypes.STRING,
    defaultValue: 'VALIDATED'
  },
  confidence_score: {
    type: DataTypes.FLOAT,
    defaultValue: 97.8
  },
  created_at: {
    type: DataTypes.STRING,
    allowNull: true
  },
  final_extraction: {
    type: DataTypes.JSON,
    allowNull: true
  },
  ocr_result: {
    type: DataTypes.JSON,
    allowNull: true
  },
  extracted_data: {
    type: DataTypes.JSON,
    allowNull: true
  }
}, {
  tableName: 'invoice_documents',
  timestamps: true
});

module.exports = InvoiceDocument;
