import { describe, expect, it } from 'vitest';
import type { UserRegistrationDetails } from '../src/types/cooperative.ts';
import { generateAgreementQrDataUrl } from '../src/utils/agreementQr.ts';
import {
  buildMembershipApplicationPdfDocument,
  buildMembershipApplicationPdfFileName,
  type ApplicationFormPdfInput,
  type LoadedPdfImage,
} from '../src/utils/applicationFormPdf.ts';

async function createValidMockBanglaNameImage(): Promise<LoadedPdfImage> {
  const dataUrl = await generateAgreementQrDataUrl('bangla-name-sample', 120);
  return {
    dataUrl: dataUrl!,
    format: 'PNG',
    width: 220,
    height: 38,
  };
}

function makeInput(
  regOverrides: Partial<UserRegistrationDetails> = {},
  inputOverrides: Partial<ApplicationFormPdfInput> = {}
): ApplicationFormPdfInput {
  const baseReg: UserRegistrationDetails = {
    nameBn: 'মোহাম্মদ তারিকুল ইসলাম',
    fatherName: 'Md. Karimul Islam Chowdhury',
    fatherNameBn: 'মোঃ করিমুল ইসলাম চৌধুরী',
    motherName: 'Fatema Begum Chowdhury',
    motherNameBn: 'ফাতেমা বেগম চৌধুরী',
    dateOfBirth: '1994-05-12',
    gender: 'male',
    maritalStatus: 'married',
    spouseName: 'Nusrat Jahan Siddiqua',
    spouseNameBn: 'নুসরাত জাহান সিদ্দিকা',
    secondaryEmail: 'tariqul.islam.work@company-bd.com',
    referenceMemberName: 'Abdur Rahman Siddiqui',
    mobile: '01711223344',
    occupation: 'Senior Software Engineer',
    companyOrganization: 'Amanah Digital Solutions Bangladesh Ltd.',
    nid: '19942691234567890',
    presentAddress:
      'House 24, Road 9/A, Dhanmondi R/A, Dhaka-1209, Bangladesh',
    permanentAddress:
      'Village: South Charbata, Road: Mosque Lane, Subarnachar, Noakhali-3812',
    presentAddressDetails: {
      careOf: 'Md. Karimul Islam Chowdhury',
      villageRoadHouse: 'House 24, Road 9/A, Flat 4B, Dhanmondi Residential Area',
      division: 'Dhaka',
      district: 'Dhaka',
      upazila: 'Dhanmondi',
      postOffice: 'Dhanmondi Sub Post Office',
      postCode: '1209',
    },
    permanentAddressDetails: {
      careOf: 'Md. Karimul Islam Chowdhury',
      villageRoadHouse: 'Village South Charbata, Mosque Lane, Ward 04',
      division: 'Chattogram',
      district: 'Noakhali',
      upazila: 'Subarnachar',
      postOffice: 'Charbata Khaser Hat',
      postCode: '3812',
    },
    photoUrl: 'https://ik.imagekit.io/demo/applicant-photo.jpg',
    signatureUrl: 'https://ik.imagekit.io/demo/signature-300x80.png',
    digitalAgreement: {
      agreementId: 'AGR-20261215-9F4A2B1C',
      charterVersion: 'Constitution Articles 1-22 (Rev. Dec 2026 · VISION-36)',
      signedAt: '2026-12-15T10:30:00.000Z',
      declarationText:
        'I hereby declare that all personal, address, employment, and nominee information provided in this membership application is true, accurate, and complete. By signing and submitting this application, I execute my official Digital Membership Agreement with Amanah Shariah Cooperative (VISION-36) and agree to abide by the Constitution Charter (Articles 1–22 · Rev. Dec 2026 · VISION-36) and governance policies, including monthly savings obligations and Shariah-compliant interest-free Qard Hasan principles.',
      sha256Hash: '9f4a2b1c8d7e6f5a4b3c2d1e0f9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d3e2f1a',
      storageFormat: 'encrypted_json',
    },
    nominees: [
      {
        name: 'Nusrat Jahan Siddiqua',
        nameBn: 'নুসরাত জাহান সিদ্দিকা',
        dateOfBirth: '1997-08-19',
        gender: 'female',
        occupation: 'School Teacher',
        relation: 'Spouse',
        nidOrBirthReg: '19972691234567891',
        identityDocType: 'nid',
        mobile: '01811223344',
        address:
          'House 24, Road 9/A, Flat 4B, Dhanmondi Residential Area, Dhanmondi, Dhaka-1209',
        sharePercentage: 100,
      },
    ],
    ...regOverrides,
  };

  return {
    applicantName: 'Mohammad Tariqul Islam',
    email: 'mohammad.tariqul.islam@gmail.com',
    memberCode: 'AMN-0042',
    status: 'pending_approval',
    submittedAt: '2026-12-15T10:30:00.000Z',
    fundName: 'Amanah Shariah Cooperative (VISION-36)',
    registrationDetails: baseReg,
    ...inputOverrides,
  };
}

async function getFullBanglaOverrides() {
  const mockImg = await createValidMockBanglaNameImage();
  return {
    banglaNameImages: {
      nameBn: mockImg,
      fatherNameBn: mockImg,
      motherNameBn: mockImg,
      spouseNameBn: mockImg,
      nominees: [mockImg],
    },
  };
}

describe('Membership Application & Digital Agreement PDF single-page layout', () => {
  it('keeps basic application with blanked Social Media on Page 1 and fills Page 1 cleanly', async () => {
    const input = makeInput({
      socialMedia: undefined,
      primaryBankInfo: undefined,
      nidFrontUrl: undefined,
      nidBackUrl: undefined,
    });

    const result = await buildMembershipApplicationPdfDocument(
      input,
      await getFullBanglaOverrides()
    );
    expect(result.mainAgreementPages).toBe(1);
    expect(result.totalPages).toBe(1);
    expect(result.page1FinalY).toBeGreaterThanOrEqual(785);
    expect(result.page1FinalY).toBeLessThanOrEqual(818);

    const page1Content = result.doc.output();
    expect(page1Content).toContain('SOCIAL MEDIA PROFILES');
    expect(page1Content).toContain('WHATSAPP');
    expect(page1Content).toContain('FACEBOOK PROFILE');
    expect(page1Content).toContain('LINKEDIN PROFILE');
  });

  it('keeps Main Agreement on a single page when Social Media profile links are filled', async () => {
    const input = makeInput({
      socialMedia: {
        whatsapp: '+8801711223344',
        facebook: 'https://www.facebook.com/mohammad.tariqul.islam.amanah',
        linkedin: 'https://www.linkedin.com/in/mohammad-tariqul-islam-software-engineer',
      },
      primaryBankInfo: undefined,
      nidFrontUrl: undefined,
      nidBackUrl: undefined,
    });

    const result = await buildMembershipApplicationPdfDocument(
      input,
      await getFullBanglaOverrides()
    );
    expect(result.mainAgreementPages).toBe(1);
    expect(result.totalPages).toBe(1);
    expect(result.page1FinalY).toBeGreaterThanOrEqual(785);
    expect(result.page1FinalY).toBeLessThanOrEqual(818);
  });

  it('keeps Main Agreement on Page 1 even with Bank Info, Social Media, 5 Bangla names, Spouse, Secondary Email & Long Addresses', async () => {
    const input = makeInput({
      primaryBankInfo: {
        bankName: 'Islami Bank Bangladesh PLC',
        branchName: 'Dhanmondi Model Town Branch, Dhaka',
        accountName: 'Mohammad Tariqul Islam',
        accountNo: '20502140204567819',
      },
      socialMedia: {
        whatsapp: '+8801711223344',
        facebook: 'https://www.facebook.com/mohammad.tariqul.islam.amanah.cooperative.dhaka',
        linkedin: 'https://www.linkedin.com/in/mohammad-tariqul-islam-senior-software-engineer-dhaka',
      },
      nidFrontUrl: undefined,
      nidBackUrl: undefined,
    });

    const result = await buildMembershipApplicationPdfDocument(
      input,
      await getFullBanglaOverrides()
    );
    expect(result.mainAgreementPages).toBe(1);
    expect(result.totalPages).toBe(1);
    expect(result.page1FinalY).toBeGreaterThanOrEqual(785);
    expect(result.page1FinalY).toBeLessThanOrEqual(818);
  });

  it('places the complete signed agreement on Page 1 and Identity Document scans on Appendix Page 2', async () => {
    const input = makeInput({
      primaryBankInfo: {
        bankName: 'Dutch-Bangla Bank PLC',
        branchName: 'Satmasjid Road Branch, Dhanmondi',
        accountName: 'Mohammad Tariqul Islam',
        accountNo: '1151010234567',
      },
      socialMedia: {
        whatsapp: '01711223344',
        facebook: 'https://facebook.com/tariqul.islam.bd',
        linkedin: 'https://linkedin.com/in/tariqul-islam-bd',
      },
      nidFrontUrl: 'https://ik.imagekit.io/demo/nid-front.jpg',
      nidBackUrl: 'https://ik.imagekit.io/demo/nid-back.jpg',
      nominees: [
        {
          name: 'Nusrat Jahan Siddiqua',
          nameBn: 'নুসরাত জাহান সিদ্দিকা',
          dateOfBirth: '1997-08-19',
          gender: 'female',
          occupation: 'School Teacher',
          relation: 'Spouse',
          nidOrBirthReg: '19972691234567891',
          identityDocType: 'nid',
          identityFrontUrl: 'https://ik.imagekit.io/demo/nominee-nid-front.jpg',
          identityBackUrl: 'https://ik.imagekit.io/demo/nominee-nid-back.jpg',
          mobile: '01811223344',
          address: 'House 24, Road 9/A, Dhanmondi, Dhaka-1209',
          sharePercentage: 100,
        },
      ],
    });

    const result = await buildMembershipApplicationPdfDocument(
      input,
      await getFullBanglaOverrides()
    );
    expect(result.mainAgreementPages).toBe(1);
    expect(result.totalPages).toBe(2);
    expect(result.page1FinalY).toBeGreaterThanOrEqual(785);
    expect(result.page1FinalY).toBeLessThanOrEqual(818);
  });

  it('names downloaded Digital Agreement PDF files using capitalized words and uppercase member codes', () => {
    const fixedDate = new Date('2026-12-15T10:00:00.000Z');
    expect(
      buildMembershipApplicationPdfFileName(
        { memberCode: 'ac001', applicantName: 'Md. Mehedy Hasan' },
        fixedDate
      )
    ).toBe('Amanah-Digital-Agreement-AC001-2026-12-15.pdf');

    expect(
      buildMembershipApplicationPdfFileName(
        { applicantName: 'md. mehedy hasan' },
        fixedDate
      )
    ).toBe('Amanah-Digital-Agreement-Md-Mehedy-Hasan-2026-12-15.pdf');
  });
});
