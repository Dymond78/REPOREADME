import QRCode from 'qrcode';
import fs from 'fs';
import path from 'path';

const qrConfigs = [
  {
    tierId: 'starter',
    name: 'Starter Plan ($2.99)',
    url: 'https://www.paypal.com/ncp/payment/VN39XMVC4PL2E',
    files: [
      'public/RepoReadme-qrcode.png',
      'public/assets/qr/starter-qr.png',
    ],
  },
  {
    tierId: 'pro',
    name: 'Pro Monthly ($9.99/mo)',
    url: 'https://www.paypal.com/ncp/payment/2JMH8JEG4EQ3L',
    files: [
      'public/RepoReadme-mth-qrcode.png',
      'public/assets/qr/pro-monthly-qr.png',
    ],
  },
  {
    tierId: 'pro_annual',
    name: 'Pro Annual ($93.99/yr - 20 writes & 15 rewrites/mo)',
    url: 'https://www.paypal.com/ncp/payment/QZMZWCRHSJTPQ',
    files: [
      'public/RepoReadme-yearly-qrcode (1).png',
      'public/RepoReadme-yearly-qrcode.png',
      'public/assets/qr/pro-annual-qr.png',
    ],
  },
];

async function run() {
  fs.mkdirSync('public/assets/qr', { recursive: true });

  for (const config of qrConfigs) {
    // Generate high quality PNG buffer
    const pngBuffer = await QRCode.toBuffer(config.url, {
      type: 'png',
      width: 512,
      margin: 3,
      color: {
        dark: '#000000',
        light: '#FFFFFF',
      },
      errorCorrectionLevel: 'M',
    });

    // Also generate clean SVG string
    const svgString = await QRCode.toString(config.url, {
      type: 'svg',
      margin: 3,
      color: {
        dark: '#000000',
        light: '#FFFFFF',
      },
      errorCorrectionLevel: 'M',
    });

    for (const filePath of config.files) {
      fs.writeFileSync(filePath, pngBuffer);
      console.log(`Saved PNG QR code to ${filePath}`);
    }

    const svgPath = `public/assets/qr/${config.tierId}.svg`;
    fs.writeFileSync(svgPath, svgString);
    console.log(`Saved SVG QR code to ${svgPath}`);
  }

  console.log('All QR codes generated successfully!');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
