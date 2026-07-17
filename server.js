const pdfjsLib = require('pdfjs-dist');
const fs = require('fs-extra');
const path = require('path');
const sharp = require('sharp');
const { exec } = require('child_process');
const express = require('express');
const multer = require('multer');
const cors = require('cors');

const app = express();
const upload = multer({ dest: 'temp/' });

const PORT = process.env.PORT || 3000;
const LOGGER = false;

// Load districts data for Bengali to English conversion
const districtsData = JSON.parse(fs.readFileSync(path.join(__dirname, 'districts.json'), 'utf8'));

function convertDistrictBnToEn(bengaliName) {
  if (!bengaliName) return '';
  
  // Normalize Bengali text - handle character variants
  const normalizedInput = bengaliName
    .replace(/য়/g, 'য়')
    .replace(/র‍্য/g, 'র্য')
    .trim();
  
  const district = districtsData.districts.find(d => {
    const normalizedDistrict = d.nameBn
      .replace(/য়/g, 'য়')
      .replace(/র‍্য/g, 'র্য')
      .trim();
    return normalizedDistrict === normalizedInput;
  });
  
  return district ? district.nameEn : bengaliName;
}

const UPLOADS_PATH = "uploads";

const ROUTES = "sign-to-nid/pdf-fetch";

const getUserPath = (nid) => `user-${nid}.png`;
const getSignPath = (nid) => `sign-${nid}.png`;



app.use(cors());
app.use(express.json());
app.use(express.static(UPLOADS_PATH));

app.get(`/${ROUTES}/${UPLOADS_PATH}/:filename`, (req, res) => {
  const filename = req.params.filename;
  const filePath = path.join(__dirname, UPLOADS_PATH, filename);
  
  if (fs.existsSync(filePath)) {
    res.sendFile(filePath);
  } else {
    res.status(404).json({
      code: 404,
      success: false,
      message: "File not found"
    });
  }
});

app.get('/sign-to-nid', (req, res) => {
  res.json({
    code: 200,
    success: true,
    message: "Server is running",
    endpoint: `/${ROUTES}`
  });
});

async function extractImagesFromPDF(pdfPath, outputDir) {
  try {
    await fs.ensureDir(outputDir);
    if (LOGGER) console.log(`Processing PDF: ${pdfPath}`);

    const loadingTask = pdfjsLib.getDocument(pdfPath);
    const pdfDocument = await loadingTask.promise;
    if (LOGGER) console.log(`Total pages: ${pdfDocument.numPages}`);

    let imageCount = 0;
    let userImage = null;
    let signImage = null;

    for (let pageNum = 1; pageNum <= pdfDocument.numPages; pageNum++) {
      const page = await pdfDocument.getPage(pageNum);
      const operatorList = await page.getOperatorList();
      if (LOGGER) console.log(`Processing page ${pageNum}...`);

      for (let i = 0; i < operatorList.fnArray.length; i++) {
        const fn = operatorList.fnArray[i];
        
        if (fn === pdfjsLib.OPS.paintImageXObject || 
            fn === pdfjsLib.OPS.paintJpegXObject ||
            fn === pdfjsLib.OPS.paintInlineImageXObject) {
          
          const args = operatorList.argsArray[i];
          const imageName = args[0];
          
          const commonObjs = page.commonObjs;
          const objs = page.objs;
          
          try {
            let imageData;
            
            if (commonObjs.has(imageName)) {
              imageData = await commonObjs.get(imageName);
            } else if (objs.has(imageName)) {
              imageData = await objs.get(imageName);
            }

            if (imageData && imageData.data) {
              const outputPath = path.join(outputDir, `image_${imageCount}.png`);
              
              let sharpInstance;
              
              if (imageData.kind === pdfjsLib.ImageKind.GRAYSCALE_1BPP) {
                sharpInstance = sharp(Buffer.from(imageData.data), {
                  raw: { width: imageData.width, height: imageData.height, channels: 1 }
                }).toColourspace('b-w');
              } else if (imageData.kind === pdfjsLib.ImageKind.RGB_24BPP) {
                sharpInstance = sharp(Buffer.from(imageData.data), {
                  raw: { width: imageData.width, height: imageData.height, channels: 3 }
                });
              } else if (imageData.kind === pdfjsLib.ImageKind.RGBA_32BPP) {
                sharpInstance = sharp(Buffer.from(imageData.data), {
                  raw: { width: imageData.width, height: imageData.height, channels: 4 }
                });
              } else if (imageData.kind === pdfjsLib.ImageKind.GRAYSCALE_8BPP) {
                sharpInstance = sharp(Buffer.from(imageData.data), {
                  raw: { width: imageData.width, height: imageData.height, channels: 1 }
                });
              } else {
                const channels = imageData.data.length / (imageData.width * imageData.height);
                sharpInstance = sharp(Buffer.from(imageData.data), {
                  raw: { width: imageData.width, height: imageData.height, channels: Math.floor(channels) }
                });
              }
              
              await sharpInstance.png().toFile(outputPath);
              if (LOGGER) console.log(`Extracted: ${outputPath}`);
              
              
              if (imageCount === 0) {
                userImage = `image_${imageCount}.png`;
              } else if (imageCount === 1) {
                signImage = `image_${imageCount}.png`;
              }
              
              imageCount++;
            }
          } catch (err) {
            if (LOGGER) console.log(`Could not extract image ${imageName}: ${err.message}`);
          }
        }
      }
    }

    if (LOGGER) console.log(`Extraction complete! Total images extracted: ${imageCount}`);
    return { userImage, signImage, totalImages: imageCount };

  } catch (error) {
    if (LOGGER) console.error('Error extracting images:', error.message);
    throw error;
  }
}

async function extractTextFromPDF(pdfPath, outputDir) {
  try {
    if (LOGGER) console.log(`Extracting text from PDF...`);
    
    const phpScriptPath = path.join(__dirname, 'PdfParser.php');
    
    return new Promise((resolve, reject) => {
      exec(`php "${phpScriptPath}" "${pdfPath}"`, (error, stdout, stderr) => {
        if (error) {
          if (LOGGER) console.error('PHP extraction failed');
          resolve('');
        } else {
          resolve(stdout);
        }
      });
    });
    
  } catch (error) {
    if (LOGGER) console.error('Error extracting text:', error.message);
    throw error;
  }
}

function toEnglishDigits(str) {
  const bn = '০১২৩৪৫৬৭৮৯';
  return String(str).replace(/[০-৯]/g, (d) => String(bn.indexOf(d)));
}

function emptyAddressDetails() {
  return {
    division: '',
    district: '',
    rmo: '',
    upozila: '',
    unionWard: '',
    ward: '',
    mouza: '',
    village: '',
    homeHolding: '',
    postOffice: '',
    postalCode: '',
    region: ''
  };
}

function parseAddressBlock(addressLines) {
  const details = emptyAddressDetails();

  
  let headerLine = '';
  let contentLines = [];
  
  
  const firstLineHasDivision = addressLines[0]?.includes('Division');
  
  if (firstLineHasDivision) {
    headerLine = addressLines[0];
    contentLines = addressLines.slice(1);
  } else {
    
    const divisionLineIndex = addressLines.findIndex((line) => line.includes('Division'));
    if (divisionLineIndex !== -1) {
      headerLine = addressLines[divisionLineIndex];
      contentLines = addressLines.slice(divisionLineIndex + 1);
    } else {
      contentLines = addressLines;
    }
  }
  
  
  const divisionMatch = headerLine.match(/Division\s*([^\s\t]+)/);
  if (divisionMatch) details.division = divisionMatch[1].trim();

  const districtMatch = headerLine.match(/District\s*([^\s\t]+)/);
  if (districtMatch) details.district = districtMatch[1].trim();

  const rmoLine = contentLines.find((line) => line.includes('RMO'));
  if (rmoLine) {
    let rmoValue = rmoLine.replace('RMO', '').replace(/\s*City.*/, '').trim();
    
    if (rmoValue.startsWith('সিটি') || rmoValue.startsWith('City')) {
      rmoValue = rmoLine.replace(/.*RMO/, '').replace(/\s*City.*/, '').trim();
    }
    
    rmoValue = rmoValue.replace(/^(Present Address|Permanent Address)\s*/, '').trim();
    details.rmo = rmoValue;
  }

  const upozilaLine = contentLines.find((line) => line.includes('Upozila'));
  if (upozilaLine) {
    const parts = upozilaLine.split('\t');
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      if (part.includes('Upozila') && part.includes('Union/Ward')) {
        
        const upozilaMatch = part.match(/Upozila\s*(.+?)\s*Union\/Ward/);
        if (upozilaMatch) {
          details.upozila = upozilaMatch[1].trim();
        }
        const unionWardMatch = part.match(/Union\/Ward(.*)/);
        if (unionWardMatch) {
          details.unionWard = unionWardMatch[1].trim();
        }
      } else if (part.includes('Upozila')) {
        let upozilaValue = part.replace('Upozila', '').trim();
        
        if (!upozilaValue && i + 1 < parts.length) {
          upozilaValue = parts[i + 1].trim();
        }
        
        upozilaValue = upozilaValue.replace(/Union\/Ward.*/, '').trim();
        details.upozila = upozilaValue;
      } else if (part.includes('Union/Ward')) {
        details.unionWard = part.replace('Union/Ward', '').trim();
      }
    }
  }
  
  
  if (!details.upozila) {
    const separateUpozilaLine = contentLines.find((line) => line.startsWith('Upozila') && !line.includes('Union/Ward'));
    if (separateUpozilaLine) {
      details.upozila = separateUpozilaLine.replace('Upozila', '').trim();
    }
  }
  
  
  const separateUnionLine = contentLines.find((line) => line.startsWith('Union/Ward'));
  if (separateUnionLine && !details.unionWard) {
    details.unionWard = separateUnionLine.replace('Union/Ward', '').trim();
  }

  const mouzaIndex = contentLines.findIndex((line) => line.includes('Mouza/Moholla'));
  if (mouzaIndex !== -1) {
    const mouzaLine = contentLines[mouzaIndex];
    let mouza = mouzaLine.split('\t')[0].replace('Mouza/Moholla', '').trim();
    
    if (mouza === 'Additional' || mouza === 'Ward') mouza = '';
    
    if (mouza.endsWith('Additional')) {
      mouza = mouza.replace('Additional', '').trim();
    }
    
    
    if (mouzaIndex + 1 < contentLines.length) {
      const nextLine = contentLines[mouzaIndex + 1].trim();
      const skipNext = ['Additional', 'Ward For', 'Union', 'Porishod', '-', 'Ward'].some((p) => nextLine.startsWith(p));
      if (nextLine && !skipNext && !nextLine.includes('Mouza/Moholla') && !nextLine.includes('Village/Road')) {
        mouza = mouza ? `${mouza} ${nextLine}` : nextLine;
      }
    }
    
    
    if (!mouza && mouzaIndex + 2 < contentLines.length) {
      const afterAdditionalLine = contentLines[mouzaIndex + 2].trim();
      const skipAfter = ['Ward For', 'Union', 'Porishod', '-', 'Village/Road', 'Ward'].some((p) => afterAdditionalLine.startsWith(p) || afterAdditionalLine.includes(p));
      if (afterAdditionalLine && !skipAfter && !afterAdditionalLine.includes('Mouza/Moholla')) {
        mouza = afterAdditionalLine;
      }
    }
    
    details.mouza = mouza;
  }

  const villageLine = contentLines.find((line) => line.includes('Village/Road'));
  if (villageLine) {
    const wardMatch = villageLine.match(/^(\d+)\s/);
    if (wardMatch) details.ward = wardMatch[1];

    
    const villageIndex = contentLines.indexOf(villageLine);
    for (let i = villageIndex + 1; i < contentLines.length; i++) {
      const line = contentLines[i];
      if (line.includes('Home/Holding')) {
        
        const homeHoldingMatch = line.match(/^(.+?)\s+Home\/Holding/);
        if (homeHoldingMatch) {
          const potentialVillage = homeHoldingMatch[1].trim();
          if (potentialVillage && potentialVillage !== 'No' && potentialVillage !== '-' && !potentialVillage.includes('Village/Road')) {
            details.village = potentialVillage;
          }
        }
        break;
      }
    }
    
    
    if (!details.village) {
      const parts = villageLine.split('\t');
      for (const part of parts) {
        if (part.includes('Village/Road')) {
          let villageValue = part.replace('Village/Road', '').trim();
          
          if (!/^\d+$/.test(villageValue) && villageValue) {
            details.village = villageValue;
          }
        }
      }
      
      
      if (villageIndex + 1 < contentLines.length && !details.village) {
        const nextLine = contentLines[villageIndex + 1].trim();
        if (nextLine && !nextLine.startsWith('Home/Holding') && !nextLine.startsWith('Post Office') && 
            !nextLine.startsWith('Additional') && !/^\d+$/.test(nextLine)) {
          details.village = nextLine;
        }
      }
      
      
      if (!details.village) {
        for (let i = villageIndex + 1; i < contentLines.length; i++) {
          const line = contentLines[i].trim();
          if (line.startsWith('Home/Holding')) {
            break;
          }
          if (line && !line.startsWith('Additional') && !line.startsWith('Post Office') && 
              !/^\d+$/.test(line) && !line.includes('Mouza/Moholla')) {
            details.village = line;
            break;
          }
        }
      }
      
      
      if (!details.village && villageIndex + 2 < contentLines.length) {
        const afterAdditionalLine = contentLines[villageIndex + 2].trim();
        const skipAfter = ['Home/Holding', 'Post Office', 'Ward For', 'Union', 'Porishod'].some((p) => afterAdditionalLine.startsWith(p));
        if (afterAdditionalLine && !skipAfter && !/^\d+$/.test(afterAdditionalLine)) {
          details.village = afterAdditionalLine;
        }
      }
    }
  }

  const holdingIndex = contentLines.findIndex((line) => line.includes('Home/Holding'));
  if (holdingIndex !== -1) {
    const holdingLine = contentLines[holdingIndex];
    
    const villageBeforeHolding = holdingLine.match(/^(.+?)\s+Home\/Holding/);
    if (villageBeforeHolding && !details.village) {
      const potentialVillage = villageBeforeHolding[1].trim();
      if (potentialVillage && potentialVillage !== 'No' && potentialVillage !== '-' && !potentialVillage.includes('Village/Road')) {
        details.village = potentialVillage;
      }
    }
    
    const holdingMatch = holdingLine.match(/Home\/Holding\s*No\s*(.+)/);
    if (holdingMatch) {
      details.homeHolding = holdingMatch[1].trim();
    } else {
      
      for (let i = holdingIndex + 1; i < contentLines.length; i++) {
        const nextLine = contentLines[i].trim();
        if (!nextLine || nextLine === 'No') continue;
        if (nextLine.startsWith('Post Office') || nextLine.startsWith('Region')) break;
        details.homeHolding = nextLine;
        break;
      }
    }
  }

  const postOfficeLine = contentLines.find((line) => line.includes('Post Office'));
  if (postOfficeLine) {
    const postOfficeMatch = postOfficeLine.match(/Post Office\s*(.+?)(?:\s+Postal Code\s*(.+))?$/);
    if (postOfficeMatch) {
      let potentialPostOffice = postOfficeMatch[1].trim();
      
      // Remove "Postal" word from post office name
      potentialPostOffice = potentialPostOffice.replace(/\s*Postal\s*$/, '').trim();
      
      if (potentialPostOffice !== 'Postal Code' && 
          !potentialPostOffice.startsWith('Postal Code') && 
          !potentialPostOffice.endsWith('Postal Code')) {
        details.postOffice = potentialPostOffice;
      }
      if (postOfficeMatch[2]) {
        details.postalCode = postOfficeMatch[2].trim();
      }
    }
    
    
    if (postOfficeLine.includes('Postal Code') && !details.postalCode) {
      const postalCodeMatch = postOfficeLine.match(/Postal Code\s*(.+)/);
      if (postalCodeMatch) {
        details.postalCode = postalCodeMatch[1].trim();
      }
    }
    
    if (!details.postOffice && !details.postalCode) {
      
      const postOfficeIndex = contentLines.indexOf(postOfficeLine);
      let postOfficeValue = postOfficeLine.replace('Post Office', '').trim();
      
      
      const postalMatch = postOfficeLine.match(/Post Office\s*(.+?)\s+Postal/);
      if (postalMatch) {
        const potentialPostOffice = postalMatch[1].trim();
        
        if (potentialPostOffice !== 'Code' && !potentialPostOffice.startsWith('Code')) {
          details.postOffice = potentialPostOffice;
        }
      }
      
      
      if (!details.postOffice && postOfficeIndex + 1 < contentLines.length) {
        const nextLine = contentLines[postOfficeIndex + 1].trim();
        if (nextLine && !nextLine.startsWith('Postal Code') && !nextLine.startsWith('Region') && nextLine !== 'Code' && nextLine !== 'Postal') {
          details.postOffice = postOfficeValue ? `${postOfficeValue} ${nextLine}` : nextLine;
        } else if (nextLine === 'Postal' && postOfficeIndex + 2 < contentLines.length) {
          
          if (postOfficeValue) {
            details.postOffice = postOfficeValue;
          }
        }
      }
      
      
      if (!details.postOffice && postOfficeLine.trim() === 'Post' && postOfficeIndex + 1 < contentLines.length) {
        const nextLine = contentLines[postOfficeIndex + 1].trim();
        if (nextLine === 'Office' && postOfficeIndex + 2 < contentLines.length) {
          const afterOfficeLine = contentLines[postOfficeIndex + 2].trim();
          
          const postalMatch = afterOfficeLine.match(/^(.+?)\s+Postal/);
          if (postalMatch) {
            details.postOffice = postalMatch[1].trim();
          } else if (!afterOfficeLine.includes('Postal') && !afterOfficeLine.includes('Code')) {
            
            details.postOffice = afterOfficeLine;
          }
        }
      }
    }
  }
  
  
  if (!details.postalCode) {
    const postalCodeLine = contentLines.find((line) => line.includes('Postal Code'));
    if (postalCodeLine) {
      const postalCodeMatch = postalCodeLine.match(/Postal Code\s*(.+)/);
      if (postalCodeMatch) {
        details.postalCode = postalCodeMatch[1].trim();
      }
    } else {
      
      const codeLine = contentLines.find((line) => line.trim() === 'Code');
      if (codeLine) {
        const codeIndex = contentLines.indexOf(codeLine);
        if (codeIndex + 1 < contentLines.length) {
          const nextLine = contentLines[codeIndex + 1].trim();
          if (nextLine && !nextLine.startsWith('Region') && /^\d/.test(nextLine)) {
            details.postalCode = nextLine;
          }
        }
      }
    }
  }

  const regionLine = contentLines.find((line) => line.startsWith('Region'));
  if (regionLine) {
    const regionValue = regionLine.replace('Region', '').trim();
    
    if (regionValue && regionValue !== '-') {
      details.region = regionValue;
    }
  }

  
  if (!details.region) {
    delete details.region;
  }

  return details;
}

function formatAddress(details) {
  const parts = [];
  
  if (details.homeHolding) {
    parts.push(`বাসা/হোল্ডিং: ${details.homeHolding}`);
  }
  
  if (details.village || details.mouza) {
    parts.push(`গ্রাম/রাস্তা: ${details.village || details.mouza}`);
  }
  
  if (details.postOffice) {
    const postalPart = details.postalCode ? `${details.postOffice} - ${details.postalCode}` : details.postOffice;
    parts.push(`ডাকঘর: ${postalPart}`);
  }
  
  if (details.upozila) {
    parts.push(details.upozila);
  }
  
  if (details.district) {
    parts.push(details.district);
  }
  
  return parts.join(', ');
}

function parseDocuments(lines) {
  const start = lines.findIndex((line) => line.trim() === 'Voter Documents');
  if (start === -1) return [];

  const stopPrefixes = [
    'Email', 'Blood Group', 'Education', 'Smart Card Info', 'TIN',
    'Driving', 'Passport', 'Laptop ID', '1st Spouse Name', 'Phone', 'Mobile'
  ];

  const docs = [];
  for (let i = start + 1; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    if (stopPrefixes.some((prefix) => line.startsWith(prefix))) break;
    if (['ONE', 'TWO', 'PAGE'].includes(line)) continue;
    if (line === 'VOTER FORM PAGE') {
      if (!docs.includes('VOTER FORM')) docs.push('VOTER FORM');
      continue;
    }
    if (!docs.includes(line)) docs.push(line);
  }

  return docs;
}

function parseTextData(text, pdfName) {
  const data = {
    nameBangla: '',
    nameEnglish: '',
    fatherName: '',
    motherName: '',
    spouseName: '',
    gender: '',
    occupation: '',
    nationalId: '',
    pin: '',
    dateOfBirth: '',
    birthRegistrationNo: '',
    formNo: '',
    voterNo: '',
    voterArea: '',
    slNo: '',
    nidFather: '',
    nidMother: '',
    nidSpouse: '',
    birthPlace: '',
    birthPlaceEn: '',
    dateOfToday: '',
    address: '',
    permanentAddress: '',
    education: '',
    maritalStatus: '',
    bloodGroup: '',
    mobile: '',
    email: '',
    tin: '',
    driving: '',
    passport: '',
    voterNoFather: '',
    voterNoMother: '',
    voterNoSpouse: '',
    religion: '',
    afisStatus: '',
    lockFlag: '',
    status: '',
    tag: '',
    disability: '',
    laptopId: '',
    noFinger: '',
    noFingerPrint: '',
    presentAddress: emptyAddressDetails(),
    permanentAddressDetails: emptyAddressDetails(),
    documents: [],
    userIMG: '',
    signIMG: ''
  };

  const lines = text.split('\n');

  const findLine = (prefix) => lines.find((line) => line.startsWith(prefix));

  const extractValue = (prefix, line) => {
    if (!line) return '';
    return line.substring(prefix.length).trim();
  };

  const findSectionEnd = (startIndex, endMarkers) => {
    for (let i = startIndex + 1; i < lines.length; i++) {
      if (endMarkers.some((marker) => lines[i].startsWith(marker))) {
        return i;
      }
    }
    return lines.length;
  };

  
  const nidLine = findLine('National ID');
  if (nidLine) {
    const match = nidLine.match(/\d+/);
    if (match) data.nationalId = match[0];
  }

  
  const pinLine = findLine('Pin');
  if (pinLine) {
    const match = pinLine.match(/\d+/);
    if (match) data.pin = match[0];
  }

  
  const statusLine = findLine('Status');
  if (statusLine) data.status = extractValue('Status', statusLine);

  
  const afisLine = findLine('Afis Status');
  if (afisLine) data.afisStatus = extractValue('Afis Status', afisLine);

  
  const lockLine = findLine('Lock Flag');
  if (lockLine) data.lockFlag = extractValue('Lock Flag', lockLine);

  
  const tagLine = findLine('Tag');
  if (tagLine) data.tag = extractValue('Tag', tagLine);

  
  const nameBanglaLine = findLine('Name(Bangla)');
  if (nameBanglaLine) data.nameBangla = extractValue('Name(Bangla)', nameBanglaLine);

  
  const nameEnglishLine = findLine('Name(English)');
  if (nameEnglishLine) data.nameEnglish = extractValue('Name(English)', nameEnglishLine).trim();

  
  const fatherLine = findLine('Father Name');
  if (fatherLine) data.fatherName = extractValue('Father Name', fatherLine);

  
  const motherLine = findLine('Mother Name');
  if (motherLine) {
    data.motherName = extractValue('Mother Name', motherLine);
  } else {
    
    const motherIndex = lines.findIndex((line) => line.trim() === 'Mother');
    if (motherIndex !== -1 && motherIndex + 2 < lines.length) {
      if (lines[motherIndex + 1].trim() === 'Name') {
        data.motherName = lines[motherIndex + 2].trim();
      }
    }
  }

  
  const spouseLine = findLine('Spouse Name');
  if (spouseLine) {
    const spouseValue = extractValue('Spouse Name', spouseLine);
    
    const spouseIndex = lines.indexOf(spouseLine);
    if (spouseIndex + 1 < lines.length) {
      const nextLine = lines[spouseIndex + 1].trim();
      if (nextLine.startsWith('Gender')) {
        
        data.spouseName = spouseValue;
      } else if (spouseValue === '') {
        
        if (!nextLine.startsWith('Marital') && !nextLine.startsWith('Gender')) {
          data.spouseName = nextLine;
        } else {
          data.spouseName = '';
        }
      } else {
        data.spouseName = spouseValue;
      }
    } else {
      data.spouseName = spouseValue;
    }
  } else {
    
    const spouseIndex = lines.findIndex((line) => line.trim() === 'Spouse');
    if (spouseIndex !== -1 && spouseIndex + 2 < lines.length) {
      if (lines[spouseIndex + 1].trim() === 'Name') {
        data.spouseName = lines[spouseIndex + 2].trim();
      }
    }
  }

  
  const dobLine = findLine('Date of Birth');
  if (dobLine) data.dateOfBirth = extractValue('Date of Birth', dobLine);

  
  const birthPlaceLine = findLine('Birth Place');
  if (birthPlaceLine) data.birthPlace = extractValue('Birth Place', birthPlaceLine);
  if (data.birthPlace) data.birthPlaceEn = convertDistrictBnToEn(data.birthPlace);

  
  const birthRegLine = findLine('Birth Registration');
  if (birthRegLine) {
    const birthRegIndex = lines.indexOf(birthRegLine);
    
    if (birthRegIndex + 1 < lines.length && lines[birthRegIndex + 1].trim() === 'No') {
      
      if (birthRegIndex + 2 < lines.length) {
        const potentialNumber = lines[birthRegIndex + 2].trim();
        
        if (/^\d/.test(potentialNumber) && !potentialNumber.startsWith('Father') && !potentialNumber.startsWith('Mother')) {
          data.birthRegistrationNo = potentialNumber;
        }
      }
    }
  }

  
  const formLine = findLine('Form No');
  if (formLine) data.formNo = extractValue('Form No', formLine);

  
  const voterLine = findLine('Voter No');
  if (voterLine) {
    const match = voterLine.match(/\d+/);
    if (match) data.voterNo = match[0];
  }

  
  const slLine = findLine('Sl No');
  if (slLine) {
    const match = slLine.match(/\d+/);
    if (match) data.slNo = match[0];
  }

  
  const genderLine = findLine('Gender');
  if (genderLine) data.gender = extractValue('Gender', genderLine);

  
  const maritalLine = findLine('Marital');
  if (maritalLine) data.maritalStatus = extractValue('Marital', maritalLine);

  
  const occupationLine = findLine('Occupation');
  if (occupationLine) data.occupation = extractValue('Occupation', occupationLine);

  
  const disabilityLine = findLine('Disability');
  if (disabilityLine) {
    const disabilityValue = extractValue('Disability', disabilityLine);
    if (disabilityValue && !disabilityValue.startsWith('Other')) {
      data.disability = disabilityValue;
    }
  }

  
  const educationLine = findLine('Education');
  if (educationLine) data.education = extractValue('Education', educationLine);

  
  const mobileLines = lines.filter(line => line.startsWith('Mobile'));
  for (const mobileLine of mobileLines) {
    const match = mobileLine.match(/\d+/g);
    if (match && match.length > 0) {
      data.mobile = match.join('');
      break;
    }
  }

  
  const religionLine = findLine('Religion');
  if (religionLine) data.religion = extractValue('Religion', religionLine);

  
  const voterAreaLine = findLine('Voter Area');
  if (voterAreaLine) data.voterArea = extractValue('Voter Area', voterAreaLine);

  
  const nidFatherLine = findLine('NID Father');
  if (nidFatherLine) {
    const match = nidFatherLine.match(/\d+/);
    if (match) data.nidFather = match[0];
  }

  
  const nidMotherLine = findLine('NID Mother');
  if (nidMotherLine) {
    const match = nidMotherLine.match(/\d+/);
    if (match) data.nidMother = match[0];
  }

  
  const nidSpouseLine = findLine('Nid Spouse') || findLine('NID Spouse');
  if (nidSpouseLine) {
    const match = nidSpouseLine.match(/\d+/);
    if (match) data.nidSpouse = match[0];
  }

  
  const bloodGroupLine = findLine('Blood Group');
  if (bloodGroupLine) data.bloodGroup = extractValue('Blood Group', bloodGroupLine);

  
  const tinLine = findLine('TIN');
  if (tinLine) data.tin = extractValue('TIN', tinLine);

  
  const drivingLine = findLine('Driving');
  if (drivingLine) data.driving = extractValue('Driving', drivingLine);

  
  const passportLine = findLine('Passport');
  if (passportLine) data.passport = extractValue('Passport', passportLine);

  
  const laptopLine = findLine('Laptop ID');
  if (laptopLine) data.laptopId = extractValue('Laptop ID', laptopLine);

  
  const noFingerLine = lines.find((line) => line.startsWith('No Finger ') && !line.startsWith('No Finger Print'));
  if (noFingerLine) {
    const match = noFingerLine.match(/\d+/);
    if (match) data.noFinger = match[0];
  }

  
  const noFingerPrintLine = findLine('No Finger Print');
  if (noFingerPrintLine) {
    const match = noFingerPrintLine.match(/\d+/);
    if (match) data.noFingerPrint = match[0];
  }

  
  const emailLines = lines.filter((line) => line.startsWith('Email'));
  for (const emailLine of emailLines) {
    const emailValue = extractValue('Email', emailLine);
    if (emailValue && emailValue.includes('@')) {
      data.email = emailValue;
      break;
    }
  }

  
  let presentAddressIndex = lines.findIndex((line) => line.startsWith('Present Address'));
  if (presentAddressIndex === -1) {
    
    const presentIndex = lines.findIndex((line) => line.trim() === 'Present');
    if (presentIndex !== -1 && presentIndex + 1 < lines.length && lines[presentIndex + 1].trim() === 'Address') {
      presentAddressIndex = presentIndex;
    }
  }
  
  if (presentAddressIndex !== -1) {
    
    let startIndex = presentAddressIndex;
    if (presentAddressIndex > 0 && lines[presentAddressIndex - 1].includes('Division')) {
      startIndex = presentAddressIndex - 1;
    }
    
    const presentEnd = findSectionEnd(presentAddressIndex, ['Permanent Address']);
    const addressLines = lines.slice(startIndex, presentEnd);
    data.presentAddress = parseAddressBlock(addressLines);
    data.address = formatAddress(data.presentAddress);
  }

  
  let permAddressIndex = lines.findIndex((line) => line.startsWith('Permanent Address'));
  if (permAddressIndex === -1) {
    
    const permanentIndex = lines.findIndex((line) => line.trim() === 'Permanent');
    if (permanentIndex !== -1 && permanentIndex + 1 < lines.length && lines[permanentIndex + 1].trim() === 'Address') {
      permAddressIndex = permanentIndex;
    }
  }
  
  if (permAddressIndex !== -1) {
    
    let startIndex = permAddressIndex;
    if (permAddressIndex > 0 && lines[permAddressIndex - 1].includes('Division')) {
      startIndex = permAddressIndex - 1;
    }
    
    const permEnd = findSectionEnd(permAddressIndex, [
      'Foreign Address', 'Smart Card Info', 'Education', 'Voter Documents', 'Email'
    ]);
    const addressLines = lines.slice(startIndex, permEnd);
    data.permanentAddressDetails = parseAddressBlock(addressLines);
    data.permanentAddress = formatAddress(data.permanentAddressDetails);
  }

  
  data.documents = parseDocuments(lines);

  return data;
}


app.post(`/${ROUTES}`, upload.single('pdf'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({
        code: 400,
        success: false,
        message: "No PDF file uploaded"
      });
    }

    const pdfPath = req.file.path;
    const pdfName = req.file.originalname.replace('.pdf', '');
    const uploadsDir = path.join(__dirname, UPLOADS_PATH);
    const includeRawText = req.body.raw_text === 'true' || req.query.raw_text === 'false';

    if (LOGGER) console.log(`Processing PDF: ${pdfName}`);

    
    await fs.ensureDir(uploadsDir);

    
    const { userImage, signImage } = await extractImagesFromPDF(pdfPath, uploadsDir);

    
    const text = await extractTextFromPDF(pdfPath, null);

    
    const parsedData = parseTextData(text, pdfName);

    
    if (includeRawText) {
      parsedData.raw_text = text;
    }

    
    const nid = parsedData.nationalId || pdfName;
    const userImagePath = path.join(uploadsDir, getUserPath(nid));
    const signImagePath = path.join(uploadsDir, getSignPath(nid));

    if (userImage) {
      await fs.move(path.join(uploadsDir, userImage), userImagePath, { overwrite: true });
    }
    if (signImage) {
      await fs.move(path.join(uploadsDir, signImage), signImagePath, { overwrite: true });
    }

    
    if (userImage) parsedData.userIMG = `${req.protocol}://${req.get('host')}/${ROUTES}/${UPLOADS_PATH}/${getUserPath(nid)}`;
    if (signImage) parsedData.signIMG = `${req.protocol}://${req.get('host')}/${ROUTES}/${UPLOADS_PATH}/${getSignPath(nid)}`;

    
    const jsonResponse = {
      code: 200,
      success: true,
      message: "PDF processed successfully",
      data: parsedData
    };

    
    try {
      await fs.unlink(pdfPath);
    } catch (err) {
      if (LOGGER) console.log('Error deleting uploaded PDF:', err.message);
    }

    res.json(jsonResponse);

  } catch (error) {
    if (LOGGER) console.error('Error processing PDF:', error);
    res.status(500).json({
      code: 500,
      success: false,
      message: "Error processing PDF",
      error: error.message
    });
  }
});


app.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
  console.log(`PDF processing endpoint: http://localhost:${PORT}/${ROUTES}`);
});