/*
 * Site content lives here, sourced from main.md.
 * Remaining TODO items are details main.md doesn't contain
 * (email, LinkedIn, location, repository URLs).
 * Demos marked "illustrative" are simplified walkthroughs, not live systems.
 */
window.SITE = {
  name: "Liam Morales",
  role: "AI & Machine Learning Engineer",
  email: "liamjiromorales5@gmail.com",
  github: "https://github.com/ljiro",
  linkedin: "https://www.linkedin.com/", // TODO: your LinkedIn URL

  proofPoints: [
    { value: "B.S. Computer Science", label: "Saint Louis University · Cum laude, 2026" },
    { value: "500+ clients", label: "served by ML and data-processing solutions I shipped" },
    { value: "20 min → 30 sec", label: "soil analysis per field, with a geospatial ML system" },
    { value: "1st place ×3", label: "DOST Innovation Summit and two Cordinnovation 2025 tracks" },
  ],

  /* "Right now" deck, in display order. Sourced from github.com/ljiro (public activity, Dec 2026).
     kind: "Project" | "Open source". logo: leave "" for the placeholder, or set an image path
     (e.g. "assets/img/logos/barnhouse.png") and it replaces the placeholder. */
  building: [
    {
      kind: "Project",
      repo: "ljiro/barnhouse",
      url: "https://github.com/ljiro/barnhouse",
      title: "Barnhouse",
      logo: "assets/img/logos/barnhouse.png",
      tag: "Rust",
      summary:
        "Local-first engineering intelligence for AI coding agents. It gives them persistent knowledge of your repositories: indexing, memory and task context.",
      did: "Designing and building the Rust cross-repository indexing engine, the versioned engineering memory with human approval, and the MCP layer that connects coding agents to it.",
      status: "In development",
      cta: "View repository",
    },
    {
      kind: "Open source",
      repo: "HKUDS/CLI-Anything",
      url: "https://github.com/HKUDS/CLI-Anything",
      title: "CLI-Anything",
      logo: "assets/img/logos/cli-anything.png",
      tag: "Python",
      summary:
        "A project that makes software usable by AI agents from the command line, with a hub for installing agent-ready CLI harnesses.",
      did: "Working on CLI-Hub. My open pull request makes it install Python harnesses with uv tool when pip is unavailable.",
      // Optional: link the card to a pull request. The status pill then follows its live state
      // ("Working on · PR open" / "PR merged" / "PR closed") once github-activity.json exists.
      pr: { repo: "HKUDS/CLI-Anything", number: 798, label: "Working on" },
      status: "Working on · PR open",
      cta: "View repository",
    },
    {
      kind: "Open source",
      repo: "agentclientprotocol/java-sdk",
      url: "https://github.com/agentclientprotocol/java-sdk",
      title: "Agent Client Protocol Java SDK",
      logo: "assets/img/logos/acp.png",
      tag: "Java",
      summary:
        "The Java SDK for the Agent Client Protocol, which standardises how editors and AI coding agents talk to each other.",
      did: "Maintainer of the Java SDK. Work includes a fix for non-deterministic notification ordering in AcpClientSession.",
      status: "Maintainer",
      cta: "View repository",
    },
    {
      kind: "Project",
      repo: "ljiro/chainsight",
      url: "https://github.com/ljiro/chainsight",
      title: "ChainSight",
      logo: "assets/img/logos/chainsight.png",
      tag: "Python",
      summary:
        "Open-source maritime intelligence and quantitative analytics: live vessel tracking, multi-carrier shipment visibility and predictive logistics models.",
      did: "Building the live AIS fleet map, carrier shipment tracking, versioned vessel ETA and congestion predictions, and a research workspace with walk-forward backtests.",
      status: "Go-live readiness complete",
      cta: "View repository",
    },
  ],

  projects: [
    {
      id: "soilscan",
      category: "Machine learning research · Geospatial",
      title: "SoilScan: AI-powered soil intelligence platform",
      status: "DOST research project",
      summary:
        "An end-to-end precision-agriculture platform that combines phone photos of soil with satellite imagery to estimate nitrogen, phosphorus, potassium and pH for a field. Adopted by DOST as an official research project.",
      details: [
        "57-feature pipeline built from Sentinel-2, SoilGrids v2, SRTM terrain and Sentinel-1 SAR data",
        "Random Forest and SVM models behind a FastAPI endpoint that takes a GeoJSON field polygon",
        "Multi-head ResNet-50 in PyTorch classifying N, P and K from field photographs, trained under a 4 GB VRAM limit",
        "React Native, Python and FastAPI serving predictions through REST APIs",
      ],
      demo: {
        type: "soilmap",
        note: "Simplified comparison, based on the measured turnaround per field.",
        before: [
          "Soil nutrient assessment took roughly 20 minutes per field",
          "Each field needed assembling and processing by hand",
          "Results arrived too slowly to compare many fields",
        ],
        after: [
          "Send a GeoJSON field polygon to the prediction API",
          "The pipeline builds the 57 geospatial features automatically",
          "N, P, K and pH predictions return in about 30 seconds",
        ],
      },
    },
    {
      id: "rag",
      category: "Production system · AI integration",
      title: "Retrieval-grounded customer support assistant",
      status: "Freelance, production-oriented",
      summary:
        "A support assistant that answers from a company's own product information, policies and documentation instead of guessing. Built to stay accurate, fast and affordable.",
      details: [
        "Vector database that indexes and semantically searches company documentation for each question",
        "OpenAI models through OpenRouter, with lightweight fallbacks for reliability, latency and cost",
        "Retrieval-grounded prompting, context filtering and response validation through RASA to prevent hallucinations",
        "Evaluation workflows tracking retrieval relevance, accuracy, hallucination rate, token usage and latency",
      ],
      demo: {
        type: "chat",
        note: "Illustrative walkthrough with sample questions. Not connected to a live service or real company data.",
        prompts: [
          {
            q: "What is your return policy?",
            steps: ["Embed the question", "Retrieve the matching policy passages", "Filter context and minimise the prompt", "Generate an answer grounded in those passages"],
            a: "Sample answer, quoting only what the retrieved policy text says.",
          },
          {
            q: "Do you ship to my country?",
            steps: ["Embed the question", "Search shipping documentation", "No relevant passage found", "Decline to guess and offer a human handoff"],
            a: "I couldn't find that in our documentation, so I'm passing you to the support team.",
          },
          {
            q: "What if the main model is down?",
            steps: ["Primary model request fails", "Route to a lightweight fallback model", "Validate the response against retrieved context", "Return the answer and record the failover"],
            a: "The request is retried on a backup model, so the customer still gets an answer.",
          },
        ],
      },
    },
    {
      id: "risk",
      category: "Production system · Data engineering",
      title: "Financial risk assessment pipeline",
      status: "Production",
      summary:
        "Data pipelines and machine learning that turn client financial documents into automated risk assessments, supporting more than 500 clients at Sahei Core Technologies.",
      details: [
        "End-to-end pipelines that extract, transform, validate and prepare data from client documents",
        "Logistic Regression models for automated risk assessment",
        "PostgreSQL data-access layers integrating ML into the production software",
      ],
      demo: {
        type: "beforeafter",
        note: "Simplified comparison, based on the measured processing time.",
        before: [
          "Financial data processing took roughly 5 minutes",
          "The application felt slow to respond",
          "Assessments were harder to run at scale",
        ],
        after: [
          "Extraction, transformation and validation are automated",
          "Processing takes about 2 to 3 seconds",
          "The model produces the risk assessment inside the app",
        ],
      },
    },
  ],

  experience: [
    {
      role: "AI Engineer",
      org: "Freelance · Remote",
      dates: "Nov 2025 — Oct 2026",
      description:
        "Designed a production-oriented retrieval-augmented generation pipeline for customer support, with a multi-model architecture, hallucination controls and evaluation workflows.",
      tags: ["RAG", "Vector database", "LLMs", "OpenRouter", "RASA"],
    },
    {
      role: "Machine Learning Researcher",
      org: "Department of Science and Technology · Hybrid, contractual",
      dates: "Jul 2025 — Jul 2026",
      description:
        "Built and deployed a geospatial machine learning system for soil nutrient assessment, cutting analysis from about 20 minutes to 30 seconds per field.",
      tags: ["PyTorch", "FastAPI", "Sentinel-2", "Random Forest", "SVM"],
    },
    {
      role: "Machine Learning Engineer",
      org: "Sahei Core Technologies · Hybrid, contractual",
      dates: "Jul 2025 — Nov 2025",
      description:
        "Shipped ML and data-processing solutions for 500+ clients, cutting financial data processing from about 5 minutes to 2 to 3 seconds.",
      tags: ["Data pipelines", "Logistic Regression", "PostgreSQL"],
    },
    {
      role: "Founder & Vice-Chairman",
      org: "AWS Learning Club SLU · Saint Louis University",
      dates: "Aug 2025 — Jul 2026",
      description:
        "Founded the club and grew it to 300 members and a 12-person officer team. Ran SLU's first AWS Kickoff event, led the Marketing and Operations committees, and partnered with AWS student groups at University of the Cordilleras and UP Baguio.",
      tags: ["Leadership", "AWS", "Cloud computing", "Events"],
    },
  ],

  awards: [
    "1st Place, DOST North Luzon Innovation and Technology Transfer Summit 2025",
    "1st Place, AI Solutions to Agriculture Sector, Cordinnovation 2025",
    "1st Place, AI Solutions to Food Processing Sector, Cordinnovation 2025",
    "1st Runner-Up, Fusion 2025 Case Conquest",
  ],
};
